import { type CustomerLocale, LOCALE_REGISTRY } from '@helpdock/i18n';
import type {
  Account,
  ContactDetail,
  ContactIdentityInput,
  ContactIdentityKind,
  CustomFieldDef,
} from '@helpdock/schemas';
import { contactIdentityKindSchema } from '@helpdock/schemas';
import { monoFontStyle } from '@helpdock/ui';
import {
  Box,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { useSemanticTokens } from '../../app/tokens.js';
import {
  type ContactDrafts,
  type CustomProblem,
  changedCustomValues,
  createCustomValues,
  customProblems,
  draftFor,
} from '../../custom-fields/contact-values.js';
import { useContactFields, useCustomerIdLabel } from '../../custom-fields/use-fields.js';
import { type CustomDraft, fieldLabel } from '../../tickets/custom-values.js';
import { Field, fieldErrorId } from '../../ui/field.tsx';
import { editorFor } from '../custom-fields/field-control.tsx';
import { useChannelLabel } from './use-contact-wording.js';

/** The kinds an agent may add by hand. A visitor id is issued, never typed. */
export const TYPEABLE_KINDS: readonly ContactIdentityKind[] =
  contactIdentityKindSchema.options.filter((kind) => kind !== 'visitor');

export interface ContactFormValue {
  readonly name: string;
  readonly accountId: string | null;
  readonly locale: CustomerLocale | null;
  readonly timezone: string | null;
  readonly externalId: string | null;
  /** Only the create form collects one; editing manages identifiers separately. */
  readonly identity: ContactIdentityInput | null;
  /** The brand's fields: every filled one on create, the changed ones on edit. */
  readonly custom?: Record<string, unknown>;
}

/** Two columns from 600 px, one below; the DOM order is the reading order. */
const GRID = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 4,
  alignItems: 'start',
  '@media (min-width: 600px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
} as const;

const FULL_WIDTH = { gridColumn: '1 / -1' } as const;

/**
 * The fields of the create and the edit dialog (M23-05, `Admin/Contact-Form`).
 * It is mounted when the dialog opens, so it always starts from the contact as
 * it is then, and an edit sends what was changed since.
 */
export function ContactForm({
  contact,
  accounts,
  busy,
  onClose,
  onSubmit,
}: {
  /** Null for the create form. */
  readonly contact: ContactDetail | null;
  readonly accounts: readonly Account[];
  readonly busy: boolean;
  onClose(): void;
  onSubmit(value: ContactFormValue): void;
}): ReactNode {
  const t = useT();
  const id = useId();
  const tokens = useSemanticTokens();
  const customerId = useCustomerIdLabel();
  const channelLabel = useChannelLabel();
  const contactFields = useContactFields();
  const { locale: reading } = usePreferences();
  const form = useRef<HTMLFormElement>(null);

  const [opened] = useState(contact);
  const [name, setName] = useState(opened?.name ?? '');
  const [accountId, setAccountId] = useState(opened?.account?.id ?? '');
  const [locale, setLocale] = useState<'' | CustomerLocale>(opened?.locale ?? '');
  const [timezone, setTimezone] = useState(opened?.timezone ?? '');
  const [externalId, setExternalId] = useState(opened?.externalId ?? '');
  const [kind, setKind] = useState<ContactIdentityKind>('email');
  const [identifier, setIdentifier] = useState('');
  const [drafts, setDrafts] = useState<ContactDrafts>({});
  const [problems, setProblems] = useState<ReadonlyMap<string, CustomProblem>>(new Map());

  const creating = opened === null;
  const stored = opened?.custom ?? {};
  const { fields } = contactFields;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const custom = creating
      ? createCustomValues(fields, drafts)
      : changedCustomValues(fields, stored, drafts);
    const found = customProblems(fields, custom, { creating });
    setProblems(found);
    const [first] = found.keys();
    if (first !== undefined) {
      form.current
        ?.querySelector<HTMLElement>(
          `[data-field="${first}"] :is(input:not([type="hidden"]):not([aria-hidden="true"]), textarea:not([aria-hidden="true"]), [role="combobox"])`,
        )
        ?.focus();
      return;
    }

    // A create asks for the required fields by sending `custom`, even empty; an
    // edit that changed none of them says nothing about them.
    const sends = fields.length > 0 && (creating || Object.keys(custom).length > 0);
    onSubmit({
      name: name.trim(),
      accountId: accountId === '' ? null : accountId,
      locale: locale === '' ? null : locale,
      timezone: timezone.trim() === '' ? null : timezone.trim(),
      externalId: externalId.trim() === '' ? null : externalId.trim(),
      identity: creating && identifier.trim() !== '' ? { kind, value: identifier.trim() } : null,
      ...(sends ? { custom } : {}),
    });
  };

  const setDraft = (key: string, next: CustomDraft): void => {
    setDrafts((held) => ({ ...held, [key]: next }));
    setProblems((held) => new Map([...held].filter(([other]) => other !== key)));
  };

  const textField = (
    key: string,
    label: string,
    value: string,
    onChange: (next: string) => void,
    extra: { readonly dir?: 'ltr' | 'auto'; readonly mono?: boolean; readonly hint?: string } = {},
  ): ReactNode => (
    <Field id={`${id}-${key}`} label={label} hint={extra.hint}>
      <TextField
        id={`${id}-${key}`}
        value={value}
        size="small"
        fullWidth
        onChange={(event) => {
          onChange(event.target.value);
        }}
        slotProps={{
          htmlInput: {
            dir: extra.dir ?? 'auto',
            'aria-describedby': extra.hint === undefined ? undefined : `${id}-${key}-hint`,
            ...(extra.mono === true ? { style: monoFontStyle } : {}),
          },
        }}
      />
    </Field>
  );

  const select = (
    key: string,
    label: string,
    value: string,
    onChange: (next: string) => void,
    children: ReactNode,
  ): ReactNode => (
    <Field id={`${id}-${key}`} label={label}>
      <TextField
        id={`${id}-${key}`}
        select
        size="small"
        fullWidth
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        slotProps={{
          select: { displayEmpty: true, SelectDisplayProps: { 'aria-label': label } },
        }}
      >
        {children}
      </TextField>
    </Field>
  );

  const errorText = (def: CustomFieldDef, label: string, problem: CustomProblem): string => {
    if (problem === 'invalid') {
      return t(`tickets:details.customRefused.${def.type}`);
    }
    if (!creating) {
      return t('contacts:dialog.required.kept', { field: label });
    }
    if (def.type === 'country') {
      return t('contacts:dialog.required.country');
    }
    if (def.type === 'select' || def.type === 'multi_select' || def.type === 'person') {
      return t('contacts:dialog.required.choice', { field: label });
    }

    return t('contacts:dialog.required.other', { field: label });
  };

  const errorFor = (def: CustomFieldDef): string | undefined => {
    const problem = problems.get(def.key);

    return problem === undefined ? undefined : errorText(def, fieldLabel(def, reading), problem);
  };

  return (
    <form ref={form} onSubmit={submit} noValidate>
      <DialogTitle sx={{ fontSize: 16, fontWeight: 600 }}>
        {creating
          ? t('contacts:dialog.createTitle')
          : t('contacts:dialog.editTitle', { name: opened.name })}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Box sx={GRID}>
          <Box sx={FULL_WIDTH}>
            {textField('name', t('contacts:dialog.nameLabel'), name, setName)}
          </Box>
          {creating ? (
            <>
              {select(
                'kind',
                t('contacts:dialog.identityKindLabel'),
                kind,
                (next) => {
                  setKind(next as ContactIdentityKind);
                },
                TYPEABLE_KINDS.map((option) => (
                  <MenuItem key={option} value={option}>
                    {channelLabel(option)}
                  </MenuItem>
                )),
              )}
              {textField(
                'value',
                t('contacts:dialog.identityValueLabel'),
                identifier,
                setIdentifier,
                { dir: 'ltr', hint: t('contacts:identity.hint') },
              )}
            </>
          ) : null}
          {select('account', t('contacts:dialog.accountLabel'), accountId, setAccountId, [
            <MenuItem key="" value="">
              {t('contacts:details.noAccount')}
            </MenuItem>,
            ...accounts.map((account) => (
              <MenuItem key={account.id} value={account.id}>
                {account.name}
              </MenuItem>
            )),
          ])}
          {select(
            'locale',
            t('contacts:dialog.localeLabel'),
            locale,
            (next) => {
              setLocale(next as '' | CustomerLocale);
            },
            [
              <MenuItem key="" value="">
                {t('common:placeholder.empty')}
              </MenuItem>,
              <MenuItem key="en" value="en">
                English
              </MenuItem>,
              <MenuItem key="ar" value="ar">
                العربية
              </MenuItem>,
              // A contact set to another language keeps it, rather than losing it on save.
              ...(opened?.locale && opened.locale !== 'en' && opened.locale !== 'ar'
                ? [
                    <MenuItem key={opened.locale} value={opened.locale}>
                      {LOCALE_REGISTRY[opened.locale].nativeName}
                    </MenuItem>,
                  ]
                : []),
            ],
          )}
          {textField('timezone', t('contacts:dialog.timezoneLabel'), timezone, setTimezone, {
            dir: 'ltr',
          })}
          {textField('external', customerId, externalId, setExternalId, {
            dir: 'ltr',
            mono: true,
          })}
        </Box>

        {contactFields.isError ? (
          <Typography variant="body2" role="alert" sx={{ color: tokens['status.danger.text'] }}>
            {t('contacts:dialog.fieldsFailed')}
          </Typography>
        ) : null}

        {fields.length === 0 ? null : (
          <Box
            component="section"
            aria-labelledby={`${id}-more`}
            sx={{
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              borderBlockStart: `1px solid ${tokens['border.default']}`,
              paddingBlockStart: 4,
            }}
          >
            <Typography id={`${id}-more`} variant="bodyStrong" component="h3">
              {t('contacts:dialog.moreDetails')}
            </Typography>
            <Box sx={GRID}>
              {fields.map((def) => (
                <CustomFormField
                  key={def.id}
                  def={def}
                  draft={draftFor(def, drafts, stored)}
                  error={errorFor(def)}
                  onDraft={(next) => {
                    setDraft(def.key, next);
                  }}
                />
              ))}
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions
        // MUI's spacing is a margin on the second button, which would inset the stacked one.
        disableSpacing
        // The inline padding of DialogContent, so the buttons end where the fields do.
        sx={{
          paddingBlock: 4,
          paddingInline: 6,
          gap: 2,
          '@media (max-width: 599.95px)': {
            flexDirection: 'column-reverse',
            alignItems: 'stretch',
          },
        }}
      >
        <Button variant="text" onClick={onClose} disabled={busy}>
          {t('common:actions.cancel')}
        </Button>
        <Button
          type="submit"
          variant="contained"
          // Until the fields are read, a create could not ask for the required ones.
          disabled={busy || name.trim() === '' || (creating && contactFields.isPending)}
        >
          {creating ? t('contacts:dialog.createSubmit') : t('contacts:dialog.editSubmit')}
        </Button>
      </DialogActions>
    </form>
  );
}

/** One of the brand's fields: its label, the control of its type and what is wrong with it. */
function CustomFormField({
  def,
  draft,
  error,
  onDraft,
}: {
  readonly def: CustomFieldDef;
  readonly draft: CustomDraft;
  readonly error: string | undefined;
  onDraft(next: CustomDraft): void;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();
  const id = useId();
  const label = fieldLabel(def, locale);
  const marker = def.required ? t('contacts:dialog.requiredMarker') : undefined;

  return (
    <Box data-field={def.key} sx={{ minWidth: 0, ...(def.type === 'long_text' ? FULL_WIDTH : {}) }}>
      <Field id={id} label={label} marker={marker} error={error}>
        {editorFor({
          def,
          id,
          label: marker === undefined ? label : `${label} ${marker}`,
          draft,
          disabled: false,
          refused: error !== undefined,
          described: error === undefined ? undefined : fieldErrorId(id),
          none: t('common:placeholder.empty'),
          onDraft,
          // Nothing is saved on its own here: the primary sends everything at once.
          onCommit: () => undefined,
        })}
      </Field>
    </Box>
  );
}
