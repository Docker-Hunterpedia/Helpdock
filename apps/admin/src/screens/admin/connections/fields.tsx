import { monoFontStyle } from '@helpdock/ui';
import { Box, Button, TextField, Typography } from '@mui/material';
import { Check, Copy } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { Field, fieldDescribedBy } from '../../../ui/field.tsx';
import { Switch } from '../../../ui/switch.tsx';

export function TextInput({
  label,
  value,
  onChange,
  hint,
  error,
  dir = 'auto',
  inputMode,
  maxLength,
  readOnly = false,
  mono = false,
  masked = false,
}: {
  readonly label: string;
  readonly value: string;
  onChange?(value: string): void;
  /** A key or an id, read character by character. */
  readonly mono?: boolean;
  readonly masked?: boolean;
  readonly readOnly?: boolean;
  readonly hint?: string;
  readonly error?: string | undefined;
  readonly dir?: 'auto' | 'ltr';
  readonly inputMode?: 'url' | 'email' | 'tel';
  readonly maxLength?: number;
}): ReactNode {
  const id = useId();

  return (
    <Field id={id} label={label} hint={hint} error={error}>
      <TextField
        id={id}
        size="small"
        type={masked ? 'password' : 'text'}
        autoComplete="off"
        value={value}
        error={error !== undefined}
        onChange={(event) => onChange?.(event.target.value)}
        slotProps={{
          htmlInput: {
            dir,
            readOnly,
            inputMode,
            maxLength,
            spellCheck: false,
            autoCapitalize: 'none',
            ...(mono ? { style: { ...monoFontStyle, fontSize: 13 } } : {}),
            'aria-invalid': error !== undefined,
            'aria-describedby': fieldDescribedBy(id, { hint, error }),
          },
        }}
      />
    </Field>
  );
}

/** A signing secret, shown once: read-only, left to right, with Copy. */
export function SecretInput({
  label,
  hint,
  secret,
}: {
  readonly label: string;
  readonly hint: string;
  readonly secret: string;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const id = useId();
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');

  const copySecret = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <Field id={id} label={label} hint={hint}>
      <Box sx={{ display: 'flex', gap: 2 }}>
        <TextField
          id={id}
          size="small"
          value={secret}
          slotProps={{
            htmlInput: {
              readOnly: true,
              dir: 'ltr',
              spellCheck: false,
              'aria-describedby': fieldDescribedBy(id, { hint }),
              style: { ...monoFontStyle, fontSize: 13 },
              onFocus: (event: { currentTarget: HTMLInputElement }) => event.currentTarget.select(),
            },
          }}
          sx={{
            flexGrow: 1,
            minWidth: 0,
            '& .MuiOutlinedInput-root': { backgroundColor: tokens['bg.muted'] },
          }}
        />
        <Button
          variant="outlined"
          color="inherit"
          startIcon={<Copy size={16} aria-hidden="true" />}
          onClick={() => void copySecret()}
          sx={{ flexShrink: 0 }}
        >
          {t('connections:settings.secret.copy')}
        </Button>
      </Box>
      <Box role="status">
        {copy === 'idle' ? null : (
          <Typography
            variant="caption"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 1,
              color: tokens[copy === 'copied' ? 'status.success.text' : 'status.danger.text'],
            }}
          >
            {copy === 'copied' ? <Check size={14} aria-hidden="true" /> : null}
            {t(
              copy === 'copied'
                ? 'connections:settings.secret.copied'
                : 'connections:settings.secret.copyFailed',
            )}
          </Typography>
        )}
      </Box>
    </Field>
  );
}

export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  onChange(checked: boolean): void;
}): ReactNode {
  const id = useId();

  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 3 }}>
      <Switch checked={checked} label={label} describedBy={id} onChange={onChange} />
      <Box sx={{ display: 'grid', gap: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {label}
        </Typography>
        <Typography id={id} variant="caption" sx={{ color: 'text.secondary' }}>
          {hint}
        </Typography>
      </Box>
    </Box>
  );
}
