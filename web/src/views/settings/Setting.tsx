import type { ReactNode } from 'react';

/** One row of the settings page: what it is (and a line of help) on the left, the controls on the right. */
export function Setting({
  label,
  labelId,
  help,
  children,
}: {
  label: string;
  /** for a radio group or list that names itself by this heading */
  labelId?: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="lp-setting">
      <div>
        <h3 id={labelId}>{label}</h3>
        {help && <p className="lp-help">{help}</p>}
      </div>
      <div className="lp-setting__body">{children}</div>
    </div>
  );
}

/** A section of the settings page; `scope` says for whom its settings apply (this device, every device, the server). */
export function SettingsSection({
  id,
  title,
  scope,
  children,
}: {
  id: string;
  title: string;
  scope?: string;
  children: ReactNode;
}) {
  return (
    <section className="lp-card lp-settings__section" id={id} aria-labelledby={`${id}-titel`}>
      {/* focusable, so a jump from the list above also moves the keyboard there */}
      <h2 id={`${id}-titel`} tabIndex={-1}>
        {title}
      </h2>
      {scope && <p className="lp-help">{scope}</p>}
      {children}
    </section>
  );
}
