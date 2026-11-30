import { useHealth } from "@/hooks/queries";

export function AudioPreprocessingOption({ checked, onChange, disabled = false, descriptionId }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  descriptionId?: string;
}) {
  const { data } = useHealth();
  const unavailable = data?.audio_preprocessing_available === false;

  return (
    <label className="flex min-h-11 items-start gap-2.5 py-2 text-xs text-ink">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0"
        aria-describedby={descriptionId}
        checked={checked}
        disabled={disabled || (unavailable && !checked)}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span>
        <span className="font-medium">Melhorar compreensão do áudio (pré-processamento inteligente)</span>
        {unavailable && <span className="mt-0.5 block text-ink-soft">A análise não está disponível neste servidor. A transcrição usa o áudio salvo.</span>}
      </span>
    </label>
  );
}
