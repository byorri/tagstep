/**
 * A text that switches between a few known values (a save state, Ausführen/Stopp) and always takes the width of the
 * longest of them, so a change of state never moves what stands beside it. The other values only hold the space:
 * hidden from the eye, from assistive technology and from find-in-page.
 */
export function StableLabel({ text, options }: { text: string; options: readonly string[] }) {
  return (
    <span className="lp-stable">
      {options
        .filter((o) => o !== text)
        .map((o) => (
          <span key={o} className="lp-stable__space" aria-hidden="true">
            {o}
          </span>
        ))}
      <span>{text}</span>
    </span>
  );
}
