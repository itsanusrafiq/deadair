import type { ComponentChildren } from 'preact'
import { useId } from 'preact/hooks'

export function Slider(p: { label: string; value: number; min: number; max: number; step: number; show: string; hint?: string; onInput: (v: number) => void }) {
  const id = useId()
  return (
    <div class="field">
      <div class="field-top">
        <label for={id}>{p.label}</label>
        <output for={id}>{p.show}</output>
      </div>
      <input id={id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} aria-valuetext={p.show} onInput={(e) => p.onInput(+e.currentTarget.value)} />
      {p.hint && <p class="hint">{p.hint}</p>}
    </div>
  )
}

export function Choice<T extends string>(p: { label: string; value: T; options: { value: T; label: ComponentChildren }[]; onChange: (v: T) => void }) {
  const id = useId()
  return (
    <fieldset class="field choice">
      <legend>{p.label}</legend>
      <div class="choices">
        {p.options.map((o) => (
          <label key={o.value} class={o.value === p.value ? 'on' : ''}>
            <input type="radio" name={id} checked={o.value === p.value} onChange={() => p.onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Check(p: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="check">
      <input type="checkbox" role="switch" checked={p.checked} onChange={(e) => p.onChange(e.currentTarget.checked)} />
      <span>
        {p.label}
        {p.hint && <small>{p.hint}</small>}
      </span>
    </label>
  )
}
