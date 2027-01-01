import {
  type AppSettings,
  appNameLength,
  appNameSchema,
  DEFAULT_APP_NAME,
  MAX_APP_NAME_LENGTH,
} from '@helpdock/schemas';
import { Box, Button, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { writeAppName } from '../../../install/public-info.js';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { Field, fieldDescribedBy } from '../../../ui/field.tsx';
import { EnvironmentLock } from '../settings/environment-lock.tsx';
import { Card } from './card.js';
import { APP_SETTINGS_QUERY_KEY, type SystemApi } from './system-api.js';

const INPUT_ID = 'app-name';

/**
 * DESIGN §6.3 InstalledAppCard (M17-11, `Admin/System-AppName`): what the app
 * is called once somebody installs it. An empty name means "Helpdock".
 */
export function InstalledAppCard({ api }: { readonly api: SystemApi }): ReactNode {
  const t = useT();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: APP_SETTINGS_QUERY_KEY,
    queryFn: () => api.appSettings(),
    retry: false,
  });

  return (
    <Card title={t('system:installedApp.title')}>
      {query.data === undefined ? (
        <Typography role="status" variant="body2" sx={{ color: 'text.secondary' }}>
          {t(query.isPending ? 'common:loading' : 'system:installedApp.loadFailed')}
        </Typography>
      ) : (
        <AppNameForm
          api={api}
          settings={query.data}
          onSaved={(saved) => {
            queryClient.setQueryData(APP_SETTINGS_QUERY_KEY, saved);
            writeAppName(saved.name);
          }}
        />
      )}
    </Card>
  );
}

function AppNameForm({
  api,
  settings,
  onSaved,
}: {
  readonly api: SystemApi;
  readonly settings: AppSettings;
  readonly onSaved: (saved: AppSettings) => void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const [name, setName] = useState(settings.name);
  const [error, setError] = useState<string | undefined>(undefined);

  const save = useMutation({
    mutationFn: (next: string) => api.saveAppSettings({ name: next }),
    onSuccess: (saved) => {
      setName(saved.name);
      onSaved(saved);
    },
  });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    // Enter in the read-only field still submits the form.
    if (settings.locked) {
      return;
    }
    const parsed = appNameSchema.safeParse(name);
    if (!parsed.success) {
      setError(
        appNameLength(name.trim()) > MAX_APP_NAME_LENGTH
          ? t('system:installedApp.errors.tooLong')
          : t('system:installedApp.errors.characters'),
      );
      return;
    }
    save.mutate(parsed.data);
  };

  const hint = settings.locked
    ? t('system:installedApp.lockHint', { envKey: 'HD_APP_NAME' })
    : t('system:installedApp.hint');

  return (
    <Box
      component="form"
      noValidate
      onSubmit={submit}
      sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}
    >
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {t('system:installedApp.body')}
      </Typography>
      <Field
        id={INPUT_ID}
        label={t('system:installedApp.label')}
        action={settings.locked ? <EnvironmentLock /> : undefined}
        hint={hint}
        error={error}
      >
        <TextField
          id={INPUT_ID}
          size="small"
          value={name}
          placeholder={DEFAULT_APP_NAME}
          onChange={(event) => {
            setName(event.target.value);
            setError(undefined);
            save.reset();
          }}
          error={error !== undefined}
          fullWidth
          slotProps={{
            htmlInput: {
              dir: 'auto',
              autoComplete: 'off',
              readOnly: settings.locked,
              'aria-describedby': fieldDescribedBy(INPUT_ID, { hint, error }),
            },
            input: { sx: settings.locked ? { backgroundColor: tokens['bg.muted'] } : {} },
          }}
        />
      </Field>
      {save.isSuccess ? (
        <AlertBanner tone="success">{t('system:installedApp.saved')}</AlertBanner>
      ) : null}
      {save.isError ? (
        <AlertBanner tone="danger">{t('system:installedApp.saveFailed')}</AlertBanner>
      ) : null}
      <Preview name={name.trim() || DEFAULT_APP_NAME} />
      {settings.locked ? null : (
        <Button
          type="submit"
          size="small"
          variant="contained"
          disabled={name.trim() === settings.name}
          loading={save.isPending}
          sx={{ alignSelf: 'flex-start' }}
        >
          {t('system:installedApp.save')}
        </Button>
      )}
    </Box>
  );
}

/** The name under a home screen icon and on a window's title bar. */
function Preview({ name }: { readonly name: string }): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const oneLine = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Typography variant="caption" sx={{ fontWeight: 500, color: 'text.secondary' }}>
        {t('system:installedApp.preview')}
      </Typography>
      <Box
        aria-hidden="true"
        data-testid="app-name-preview"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          padding: 4,
          borderRadius: '6px',
          backgroundColor: tokens['bg.canvas'],
        }}
      >
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '6px',
            width: 84,
            flexShrink: 0,
          }}
        >
          <img src="/favicon.svg" alt="" width={56} height={56} />
          <Typography variant="caption" sx={{ maxWidth: 84, ...oneLine }}>
            <bdi>{name}</bdi>
          </Typography>
        </Box>
        <Box
          sx={{
            flexGrow: 1,
            minWidth: 0,
            overflow: 'hidden',
            borderRadius: '6px',
            border: `1px solid ${tokens['border.default']}`,
            backgroundColor: tokens['bg.surface'],
          }}
        >
          <Box
            sx={{
              height: 30,
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              paddingInline: '10px',
              backgroundColor: tokens['bg.muted'],
            }}
          >
            <img src="/favicon.svg" alt="" width={16} height={16} />
            <Typography variant="caption" sx={{ fontWeight: 500, ...oneLine }}>
              <bdi>{name}</bdi>
            </Typography>
          </Box>
          <Box sx={{ height: 40 }} />
        </Box>
      </Box>
    </Box>
  );
}
