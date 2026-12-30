import {
  CONNECTION_NAME_MAX,
  type Connection,
  type ConnectionUpdateRequest,
  type DepartmentSummary,
} from '@helpdock/schemas';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { useT } from '../../../app/i18n.js';
import { useSemanticTokens } from '../../../app/tokens.js';
import { currentBrand, useSession } from '../../../auth/session.tsx';
import { isConnectionsError } from '../../../connections/api.js';
import { useConnectionsApi } from '../../../connections/context.tsx';
import { departmentsKey } from '../../../ticketing/use-departments.js';
import { AlertBanner } from '../../../ui/alert-banner.tsx';
import { LoadingSkeleton } from '../../../ui/loading-skeleton.tsx';
import { useToast } from '../../../ui/toasts.tsx';
import { isolate } from '../../tickets/format.js';
import {
  type DepartmentChoice,
  departmentChoice,
  departmentProblem,
  departmentsToSend,
} from './departments.js';
import { SecretInput, SwitchRow, TextInput } from './fields.tsx';
import { type AddressErrors, newSigningSecret, useFieldMessages } from './forms.js';
import { connectable } from './kinds.tsx';
import { connectionsKey } from './queries.js';

/**
 * A connection's settings. A changed address takes a new signing secret, made
 * here and shown once, and leaves the connection waiting to be connected again.
 */
export function EditConnectionDialog({
  connection,
  departments,
  departmentsFailed,
  onRetryDepartments,
  onClose,
  onMoved,
}: {
  readonly connection: Connection;
  /** Undefined until read; the rest of the form works without them. */
  readonly departments: readonly DepartmentSummary[] | undefined;
  readonly departmentsFailed: boolean;
  onRetryDepartments(): void;
  onClose(): void;
  /** The address changed, so the connection has to be tried and connected again. */
  onMoved(connection: Connection): void;
}): ReactNode {
  const t = useT();
  const tokens = useSemanticTokens();
  const api = useConnectionsApi();
  const brand = currentBrand(useSession());
  const queryClient = useQueryClient();
  const toast = useToast();
  const messages = useFieldMessages();
  const titleId = useId();

  const editableAddress = connectable(connection.kind)?.editableAddress === true;
  const [name, setName] = useState(connection.name);
  const [address, setAddress] = useState(connection.baseUrl);
  // `automatic`: made because the address changed, so it goes when the address comes back.
  const [newSecret, setNewSecret] = useState<{ value: string; automatic: boolean } | null>(null);
  const secret = newSecret?.value ?? null;
  const [showToAgents, setShowToAgents] = useState(connection.showToAgents);
  const [useInAutoReply, setUseInAutoReply] = useState(connection.useInAutoReply);
  const [externalId, setExternalId] = useState(connection.externalIdIsCustomerId);
  const [changedDepartments, setChangedDepartments] = useState<DepartmentChoice | null>(null);
  const [errors, setErrors] = useState<AddressErrors>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [departmentError, setDepartmentError] = useState<string | null>(null);

  const known = new Set((departments ?? []).map((department) => department.id));
  // A ticked department may be deleted while the dialog is open.
  const changed: DepartmentChoice | null =
    changedDepartments?.mode === 'some'
      ? { mode: 'some', ids: changedDepartments.ids.filter((id) => known.has(id)) }
      : changedDepartments;
  const choice = changed ?? departmentChoice(connection.departmentIds, known);
  const moved = address.trim() !== connection.baseUrl;

  const save = useMutation({
    // The request may hold a new signing secret.
    gcTime: 0,
    mutationFn: (request: ConnectionUpdateRequest) =>
      api.updateConnection(brand.id, connection.id, request),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: connectionsKey(brand.id) });
      toast({
        tone: 'success',
        message: t('connections:settings.toast.saved', { name: isolate(saved.name) }),
      });
      if (moved) {
        onMoved(saved);
      } else {
        onClose();
      }
    },
    onError: async (error) => {
      if (isConnectionsError(error) && error.reason === 'connection-department-unknown') {
        await queryClient.invalidateQueries({ queryKey: departmentsKey(brand.id) });
      }
      const { onAddress, message } = messages.refusal(error);
      if (onAddress) {
        setErrors({ address: message });
      } else {
        setRefused(message);
      }
    },
  });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const next = {
      name: messages.name(name),
      address: moved ? messages.address(address) : undefined,
    };
    const problem = departments === undefined ? null : departmentProblem(choice);
    setErrors(next);
    setRefused(null);
    setDepartmentError(
      problem === null
        ? null
        : t(
            problem === 'unchosen'
              ? 'connections:settings.edit.departmentsGone'
              : 'connections:settings.edit.departmentsRequired',
          ),
    );
    if (next.name !== undefined || next.address !== undefined || problem !== null) {
      return;
    }
    const departmentIds = departmentsToSend(changed);
    save.mutate({
      name: name.trim(),
      showToAgents,
      useInAutoReply,
      externalIdIsCustomerId: externalId,
      ...(departmentIds === undefined ? {} : { departmentIds: [...departmentIds] }),
      ...(moved ? { baseUrl: address.trim() } : {}),
      ...(secret === null ? {} : { secret }),
    });
  };

  const changeAddress = (value: string): void => {
    setAddress(value);
    const changed = value.trim() !== connection.baseUrl;
    setNewSecret((current) => {
      if (changed) {
        return current ?? { value: newSigningSecret(), automatic: true };
      }
      return current?.automatic === true ? null : current;
    });
  };

  const chooseDepartments = (next: DepartmentChoice): void => {
    setChangedDepartments(next);
    setDepartmentError(null);
  };

  const chosenIds = choice.mode === 'some' ? choice.ids : [];

  return (
    <Dialog
      open
      onClose={() => {
        if (!save.isPending && secret === null) {
          onClose();
        }
      }}
      aria-labelledby={titleId}
      fullWidth
      slotProps={{ paper: { sx: { maxWidth: 480, borderRadius: '10px' } } }}
    >
      <Box component="form" noValidate onSubmit={submit} sx={{ display: 'contents' }}>
        <DialogTitle id={titleId} sx={{ fontSize: 16, fontWeight: 600 }}>
          {t('connections:settings.edit.title', { name: isolate(connection.name) })}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {refused === null ? null : <AlertBanner tone="danger">{refused}</AlertBanner>}
          <TextInput
            label={t('connections:settings.setup.name')}
            value={name}
            onChange={setName}
            maxLength={CONNECTION_NAME_MAX}
            error={errors.name}
          />
          {editableAddress ? (
            <>
              <TextInput
                label={t('connections:settings.setup.address')}
                value={address}
                onChange={changeAddress}
                maxLength={2000}
                dir="ltr"
                inputMode="url"
                hint={t(
                  moved
                    ? 'connections:settings.edit.movedHint'
                    : 'connections:settings.setup.addressHint',
                )}
                error={errors.address}
              />
              {secret === null ? (
                <Button
                  variant="outlined"
                  color="inherit"
                  onClick={() => setNewSecret({ value: newSigningSecret(), automatic: false })}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  {t('connections:settings.edit.newSecret')}
                </Button>
              ) : (
                <SecretInput
                  label={t('connections:settings.edit.newSecretLabel')}
                  hint={t(
                    moved
                      ? 'connections:settings.edit.newSecretHint'
                      : 'connections:settings.edit.newSecretUnmovedHint',
                  )}
                  secret={secret}
                />
              )}
            </>
          ) : null}
          <SwitchRow
            label={t('connections:settings.setup.showToAgents')}
            hint={t('connections:settings.setup.showToAgentsHint')}
            checked={showToAgents}
            onChange={setShowToAgents}
          />
          <SwitchRow
            label={t('connections:settings.setup.useInAssistant')}
            hint={t('connections:settings.setup.useInAssistantHint')}
            checked={useInAutoReply}
            onChange={setUseInAutoReply}
          />
          {connection.searchesBy.includes('externalId') ? (
            <SwitchRow
              // One switch has one name: a WooCommerce shop's is the one its setup shows.
              label={t(
                connection.kind === 'woocommerce'
                  ? 'connections:settings.woocommerce.signedIn'
                  : 'connections:settings.edit.externalId',
              )}
              hint={t(
                connection.kind === 'woocommerce'
                  ? 'connections:settings.woocommerce.signedInHint'
                  : 'connections:settings.edit.externalIdHint',
              )}
              checked={externalId}
              onChange={setExternalId}
            />
          ) : null}
          {departments === undefined ? (
            departmentsFailed ? (
              <>
                <AlertBanner tone="danger">
                  {t('connections:settings.edit.departmentsFailed')}
                </AlertBanner>
                <Button
                  variant="outlined"
                  color="inherit"
                  onClick={onRetryDepartments}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  {t('connections:card.tryAgain')}
                </Button>
              </>
            ) : (
              <LoadingSkeleton rows={2} />
            )
          ) : (
            <Box
              component="fieldset"
              aria-describedby={departmentError === null ? undefined : `${titleId}-departments`}
              sx={{ border: 0, margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}
            >
              <Typography
                id={`${titleId}-departments-label`}
                component="legend"
                sx={{ fontSize: 13, fontWeight: 500 }}
              >
                {t('connections:settings.edit.departments')}
              </Typography>
              {choice.mode === 'unchosen' && departmentError === null ? (
                <Typography variant="caption" sx={{ color: tokens['status.warning.text'] }}>
                  {t('connections:settings.edit.departmentsGone')}
                </Typography>
              ) : null}
              <RadioGroup
                aria-labelledby={`${titleId}-departments-label`}
                name={`${titleId}-mode`}
                value={choice.mode === 'unchosen' ? '' : choice.mode}
                onChange={(_event, mode) =>
                  chooseDepartments(
                    mode === 'every' ? { mode: 'every' } : { mode: 'some', ids: chosenIds },
                  )
                }
              >
                <FormControlLabel
                  value="every"
                  control={<Radio size="small" />}
                  label={t('connections:settings.edit.everyDepartment')}
                />
                <FormControlLabel
                  value="some"
                  control={<Radio size="small" />}
                  label={t('connections:settings.edit.someDepartments')}
                />
              </RadioGroup>
              {choice.mode === 'some' ? (
                <Box sx={{ display: 'flex', flexDirection: 'column', paddingInlineStart: 6 }}>
                  {departments.map((department) => (
                    <FormControlLabel
                      key={department.id}
                      control={
                        <Checkbox
                          size="small"
                          checked={chosenIds.includes(department.id)}
                          onChange={(event) =>
                            chooseDepartments({
                              mode: 'some',
                              ids: event.target.checked
                                ? [...chosenIds, department.id]
                                : chosenIds.filter((id) => id !== department.id),
                            })
                          }
                        />
                      }
                      label={<bdi>{department.name}</bdi>}
                    />
                  ))}
                </Box>
              ) : null}
              {departmentError === null ? null : (
                <Typography
                  id={`${titleId}-departments`}
                  role="alert"
                  variant="caption"
                  sx={{ color: tokens['status.danger.text'] }}
                >
                  {departmentError}
                </Typography>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ padding: 4, gap: 2 }}>
          <Button variant="text" onClick={onClose} disabled={save.isPending}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {t('connections:settings.edit.save')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
