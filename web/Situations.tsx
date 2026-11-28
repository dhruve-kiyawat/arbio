import { useEffect, useState } from 'react';

type Row = Record<string, any>;
type Props = {
  initial?: string;
  load: (path: string) => Promise<any>;
  openCase: (id: string) => void;
};

const date = (value?: string) =>
  value
    ? new Date(value).toLocaleString('en-GB', {
        timeZone: 'Europe/Berlin',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Unknown date';

const label = (value: string) => value.replaceAll('_', ' ');

export default function Situations({ initial, load, openCase }: Props) {
  const [selected, setSelected] = useState(initial || '');
  const [list, setList] = useState<Row[]>([]);
  const [detail, setDetail] = useState<Row>();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void load('/situations')
      .then((response) => {
        if (!active) return;
        setList(response);
        setSelected((previous) =>
          response.some((entry: Row) => entry.id === previous) ? previous : response[0]?.id || '',
        );
      })
      .catch((cause) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    void load('/situations/' + selected)
      .then((response) => {
        if (active) setDetail(response);
      })
      .catch((cause) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [load, selected]);

  function select(next: string) {
    if (next === selected) return;
    setError('');
    setSelected(next);
  }

  const current = detail?.situation?.id === selected ? detail : undefined;
  return (
    <div className="situation-page">
      <nav aria-label="Arbio situations" className="card padded situation-selector">
        {list.map((entry) => (
          <button
            className={entry.id === selected ? 'primary' : 'secondary'}
            aria-pressed={entry.id === selected}
            key={entry.id}
            onClick={() => select(entry.id)}
          >
            {entry.id} · {entry.title}
          </button>
        ))}
      </nav>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {!current && !error && <p className="muted">Loading situation…</p>}
      {current && (
        <>
          <section className="card padded situation-section">
            <span className="badge">Arbio snapshot · {date(current.situation.snapshot_at)}</span>
            <h2>
              {current.situation.id} · {current.situation.title}
            </h2>
            <p>{current.situation.background}</p>
            <ul>
              {current.situation.analysis.map((point: string) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </section>

          <div className="two-columns">
            <section className="card padded situation-section">
              <h2>Reservations</h2>
              {current.reservations.map((entry: Row) => (
                <div className="signal-task" key={entry.reservation_id}>
                  <div>
                    <strong>
                      {entry.guest || entry.reservation_id} · Apartment {entry.apartment}
                    </strong>
                    <small>
                      {entry.role} · {entry.lifecycle && label(entry.lifecycle)}
                    </small>
                    <small>
                      {date(entry.arrival)} to {date(entry.departure)}
                    </small>
                    <small>{entry.reservation_id}</small>
                  </div>
                </div>
              ))}
            </section>

            <section className="card padded situation-section">
              <h2>Cases and incident scope</h2>
              {current.incidents.map((incident: Row) => (
                <div className="situation-incident" key={incident.key}>
                  <strong>{incident.title}</strong>
                  <small>
                    {incident.scope} scope · Apartment {incident.apartments.join(', ')} ·{' '}
                    {incident.phase === 'possible' ? 'Possible' : label(incident.state || 'open')}
                  </small>
                  {current.cases
                    .filter((entry: Row) => entry.incident_key === incident.key)
                    .map((entry: Row) => (
                      <div className="situation-case" key={entry.key}>
                        {entry.case_id ? (
                          <button className="text-button" onClick={() => openCase(entry.case_id)}>
                            {entry.title}
                          </button>
                        ) : (
                          <span>{entry.title}</span>
                        )}
                        <span className="badge">
                          {entry.case_id ? label(entry.status) : 'Possible case'}
                        </span>
                      </div>
                    ))}
                </div>
              ))}
            </section>
          </div>

          <section className="card padded situation-section">
            <h2>Work and decisions</h2>
            {current.work.map((entry: Row) => (
              <div className="signal-task" key={entry.key}>
                <div>
                  <strong>{entry.title}</strong>
                  <small>
                    {entry.team} · {entry.kind}
                    {entry.after_title && ' · After ' + entry.after_title}
                  </small>
                </div>
                <span className="badge">
                  {entry.phase === 'possible' ? 'Possible' : label(entry.status || 'Review')}
                </span>
              </div>
            ))}
          </section>

          {current.sources.length > 0 && (
            <section className="card padded situation-section">
              <h2>Snapshot evidence</h2>
              {current.sources.map((entry: Row) => (
                <details key={entry.source_id}>
                  <summary>{entry.title || entry.role}</summary>
                  <p className="muted">
                    {entry.role} · {date(entry.received_at)}
                  </p>
                  <p className="situation-source-body">{entry.body}</p>
                </details>
              ))}
            </section>
          )}

          {current.relations.length > 0 && (
            <section className="card padded situation-section">
              <h2>Related situations</h2>
              {current.relations.map((entry: Row) => (
                <div key={entry.related_id + entry.kind}>
                  <button className="text-button" onClick={() => select(entry.related_id)}>
                    {entry.related_id} · {entry.title}
                  </button>
                  <p className="muted">{entry.explanation}</p>
                </div>
              ))}
            </section>
          )}

          <section className="card padded situation-section">
            <h2>Possible events after the snapshot</h2>
            <p className="muted">
              These events are scenario inputs. They have no effect on live cases or jobs.
            </p>
            <ol className="situation-timeline">
              {current.events.map((event: Row) => (
                <li key={event.ordinal}>
                  <small>
                    {date(event.at)} · {event.actor} · {label(event.kind)}
                  </small>
                  <p>{event.body}</p>
                  <small>{event.tracks.join(' · ')}</small>
                  {event.condition && <span className="badge">Conditional</span>}
                  {event.reservation_id && <small>Reservation {event.reservation_id}</small>}
                  {event.lock_source_id && <small>Device {event.lock_source_id}</small>}
                  {event.attachments?.map((attachment: string) => (
                    <small key={attachment}>{attachment}</small>
                  ))}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </div>
  );
}
