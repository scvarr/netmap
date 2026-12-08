import { useId, useState } from 'react';

const hexPattern = '#[0-9a-fA-F]{6}';
const hexColor = new RegExp(`^${hexPattern}$`);
const palette = [
  '#202124', '#FFFFFF', '#426E99', '#007A78', '#237A3B', '#946100',
  '#B44719', '#B4233C', '#7651A9', '#657581',
];

export type ColorFieldCopy = {
  label: string; palette: string; custom: string; hex: string; invalid: string;
};

export function ColorField({ value, onChange, copy }: {
  value: string; onChange: (value: string) => void; copy: ColorFieldCopy;
}) {
  const hint = useId();
  const valid = hexColor.test(value);
  const [lastValid, setLastValid] = useState(value);
  const sample = valid ? value : lastValid;

  function update(next: string) {
    if (valid) setLastValid(value);
    onChange(next.toUpperCase());
  }

  return <fieldset className="color-field">
    <legend>{copy.label}</legend>
    <div className="color-field-inputs">
      <label>{copy.custom}
        <input type="color" value={sample} onChange={(event) => update(event.currentTarget.value)} />
      </label>
      <label>{copy.hex}
        <input type="text" value={value} onChange={(event) => update(event.currentTarget.value)}
          required pattern={hexPattern} maxLength={7} spellCheck={false} autoComplete="off"
          aria-invalid={!valid || undefined} aria-describedby={hint} />
      </label>
    </div>
    <div className="color-palette" role="group" aria-label={copy.palette}>
      {palette.map((color) => <button key={color} type="button" aria-label={color}
        aria-pressed={valid && value.toUpperCase() === color} title={color}
        style={{ backgroundColor: color }} onClick={() => update(color)} />)}
    </div>
    <small id={hint}>{copy.invalid}</small>
  </fieldset>;
}
