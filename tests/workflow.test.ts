import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, close, first, iso, read, transaction } from '../server/db';
import { seed } from '../server/seed';
import { defaultRule, evaluate, preview, type Report } from '../server/rules';
import { dispatch, linkCase, matches, transition, unlinkCase } from '../server/workflow';

test('playbook replay and live evaluator use distinct units and enforce the window', () => {
  const [same, different, repeat, late] = preview(defaultRule);
  assert.deepEqual(
    [same.matched, different.matched, repeat.matched, late.matched],
    [true, false, false, false],
  );
  const start: Report = {
    id: 'a',
    unit: '204',
    gateway: 'Gateway A',
    property: 'mitte',
    category: 'wifi',
    at: 0,
  };
  const end = { ...start, id: 'b', unit: '206', at: 15 * 60_000 };
  assert.equal(evaluate(defaultRule, [start, end], end).matched, true);
  assert.equal(
    evaluate(defaultRule, [start, { ...end, at: end.at + 1 }], { ...end, at: end.at + 1 }).matched,
    false,
  );
});

test('database preserves repair identity, undo history and exclusive task acceptance', async () => {
  process.env.RELAY_DATA_DIR = 'memory://';
  await connect();
  try {
    await transaction(seed);
    const d = read();
    const towels = await first(d, "SELECT * FROM tasks WHERE team = 'Housekeeping'");
    await transaction((tx) =>
      transition(
        tx,
        towels,
        'accepted',
        {
          role: 'operator',
          worker_id: 'mara',
          name: 'Mara Fischer',
        },
        '',
      ),
    );
    const claimedTowels = await first(d, 'SELECT worker_id, status FROM tasks WHERE id = $1', [
      towels.id,
    ]);
    assert.deepEqual(claimedTowels, { worker_id: 'nina', status: 'accepted' });

    const original = await first(
      d,
      'SELECT t.* FROM tasks t JOIN task_units tu ON tu.task_id=t.id WHERE tu.unit_id=$1',
      ['204'],
    );
    await transaction(async (tx) => {
      await tx.rows("INSERT INTO conversations VALUES('test-conv',NULL,'206','stay-206')");
      await tx.rows(`
        INSERT INTO cases(id,conversation_id,unit_id,title,category,priority,status,owner_team,opened,updated)
              VALUES('test-case','test-conv','206','Wi-Fi outage','wifi','High','open','Guest care',now(),now())
      `);
      await dispatch(tx, await first(tx, "SELECT * FROM cases WHERE id='test-case'"));
      await tx.rows("INSERT INTO rules VALUES('test-rule','mitte',2,$1,'Test',now())", [
        JSON.stringify(defaultRule),
      ]);
    });
    const [match] = await matches(d);
    assert.equal(match.task_id, original.id);
    await transaction((tx) => linkCase(tx, 'test-case', 'test-rule', original.id, 'Mara'));
    const linked = await first(d, 'SELECT * FROM tasks WHERE id=$1', [original.id]);
    assert.equal(linked.team, 'Local team');
    const [link] = await d.rows('SELECT id FROM links WHERE active');
    await transaction((tx) => unlinkCase(tx, link.id, 'Mara'));
    assert.equal(
      (await first(d, 'SELECT * FROM tasks WHERE id=$1', [original.id])).team,
      'Maintenance',
    );
    assert.equal(
      (
        await first(
          d,
          "SELECT state FROM incidents i JOIN incident_cases ic ON ic.incident_id=i.id WHERE ic.case_id='test-case'",
        )
      ).state,
      'open',
    );
    await transaction((tx) => linkCase(tx, 'test-case', 'test-rule', original.id, 'Mara'));
    const tryAccept = (which: string) =>
      transaction(async (tx) => {
        const t = await first(tx, 'SELECT * FROM tasks WHERE id=$1', [original.id]);
        await transition(
          tx,
          t,
          'accepted',
          { worker_id: which, role: 'field', team: 'Local team', name: which },
          '',
        );
      });
    await d.rows("INSERT INTO workers VALUES('casey','Casey','Local team','mitte',true)");
    const results = await Promise.allSettled([tryAccept('luca'), tryAccept('casey')]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.ok(
      ['luca', 'casey'].includes(
        (await first(d, 'SELECT worker_id FROM tasks WHERE id=$1', [original.id])).worker_id,
      ),
    );
    await d.rows("UPDATE stays SET departure=$1 WHERE id='stay-206'", [iso(-1)]);
  } finally {
    await close();
  }
});
