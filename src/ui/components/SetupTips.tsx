const TIPS = [
  'Put the camera on the bike’s centerline, 1.5–2.5 m in front. Farther = less perspective error.',
  'Camera at about shoulder height, level, pointing straight at the rider.',
  'Whole rider and bike inside the corner brackets.',
  'Plain background, ideally a different color from your kit.',
  'No bright window or lamp behind you.',
  'Don’t move the camera during a session.',
];

interface Props {
  open: boolean;
  onToggle: () => void;
}

export function SetupTips({ open, onToggle }: Props) {
  return (
    <section className="panel tips">
      <button className="tips-header" onClick={onToggle} aria-expanded={open}>
        <span>Setup tips</span>
        <span aria-hidden>{open ? '–' : '+'}</span>
      </button>
      {open && (
        <ul>
          {TIPS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      <p className="keys">
        <kbd>F</kbd> full screen <kbd>G</kbd> guides <kbd>M</kbd> mirror <kbd>B</kbd> background <kbd>R</kbd> region{' '}
        <kbd>V</kbd> mask view
      </p>
    </section>
  );
}
