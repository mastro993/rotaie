import { ALL_LEVELS } from '@rotaie/shared';

export function Legend() {
  return (
    <section className="legend" aria-label="Delay colours">
      {ALL_LEVELS.map((l) => (
        <span key={l.key}>
          <i style={{ background: l.color }} />
          {l.label}
        </span>
      ))}
      <span>
        <i className="ring" />
        About to depart
      </span>
      <span>Arrow = moving, dot = at a station</span>
    </section>
  );
}
