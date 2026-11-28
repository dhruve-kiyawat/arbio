import React from 'react';
import './building.css';

type UnitStatus = 'quiet' | 'reported' | 'linked' | 'restored';
type BuildingProps = {
  units: Array<{ label: string; status: UnitStatus }>;
  selected?: string;
  onSelect?: (label: string) => void;
};

const floors = [
  { gateway: 'A', rooms: ['204', '206'] },
  { gateway: 'B', rooms: ['201', '202'] },
];

const stateNames: Record<UnitStatus, string> = {
  quiet: 'No active report',
  reported: 'Reported',
  linked: 'Linked to repair',
  restored: 'Working again',
};

function WindowPair() {
  return (
    <span className="ar-building__glazing" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export default function Building({ units, selected, onSelect }: BuildingProps) {
  const stateOf = (label: string) => units.find((unit) => unit.label === label)?.status ?? 'quiet';

  return (
    <div className="ar-building" role="group" aria-label="Building connectivity by apartment">
      <div className="ar-building__scene">
        <div className="ar-building__ground" aria-hidden="true" />
        <div className="ar-building__tree ar-building__tree--left" aria-hidden="true">
          <i />
        </div>
        <div className="ar-building__tree ar-building__tree--small" aria-hidden="true">
          <i />
        </div>
        <div className="ar-building__house">
          <div className="ar-building__side" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div className="ar-building__roof" aria-hidden="true">
            <i />
            <i />
          </div>
          <div className="ar-building__front">
            {floors.map((floor) => {
              const isLinked = floor.rooms.some((room) => stateOf(room) === 'linked');
              const isReported = floor.rooms.some((room) => stateOf(room) === 'reported');
              return (
                <div key={floor.gateway} className="ar-building__floor">
                  {floor.rooms.map((room) => {
                    const status = stateOf(room);
                    const label = (
                      <>
                        <WindowPair />
                        <span className="ar-building__plate">
                          <i aria-hidden="true" />
                          {room}
                        </span>
                      </>
                    );
                    const className =
                      'ar-building__unit' + (selected === room ? ' is-selected' : '');
                    const accessibleName =
                      'Apartment ' +
                      room +
                      ', ' +
                      stateNames[status] +
                      ', gateway ' +
                      floor.gateway;
                    return onSelect ? (
                      <button
                        key={room}
                        type="button"
                        className={className}
                        data-state={status}
                        aria-label={accessibleName}
                        aria-pressed={selected === room}
                        title={accessibleName}
                        onClick={() => onSelect(room)}
                      >
                        {label}
                      </button>
                    ) : (
                      <span
                        key={room}
                        className={className}
                        data-state={status}
                        role="img"
                        aria-label={accessibleName}
                        title={accessibleName}
                      >
                        {label}
                      </span>
                    );
                  })}
                  <span
                    className="ar-building__connection"
                    data-state={isLinked ? 'linked' : isReported ? 'reported' : 'quiet'}
                  >
                    <i aria-hidden="true" />
                    Gateway {floor.gateway}
                  </span>
                </div>
              );
            })}
            <div className="ar-building__base" aria-hidden="true">
              <div className="ar-building__vent" />
              <div className="ar-building__door">
                <i />
              </div>
              <div className="ar-building__vent" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
