import type { HcLocale, WebFormFieldError } from '@helpdock/schemas';
import { icon } from '../help-center/site/render/icons.js';
import { esc, type Translate } from '../help-center/site/render/text.js';
import { countryOptions } from '../web-form/page/country-options.js';
import type { PageField } from '../web-form/page/render.js';
import { heading } from './portal-pages.js';
import type { NewTicketForm } from './portal-writes.js';
import { isolate } from './ticket-pages.js';

/**
 * The New ticket page (M21-04, artboard `HelpCenter/Portal-Ticket` and
 * `Portal-NewTicket`): the brand's web form fields and the departments the
 * portal shows, without the email field, then Attach files, the private mark
 * when the customer's company can see their tickets, Cancel and Send.
 *
 * A plain form that posts and redirects. Every error is a line under its own
 * field, named by it with `aria-describedby`, and the page keeps what was typed.
 */

export interface NewTicketState {
  readonly values: ReadonlyMap<string, readonly string[]>;
  readonly department: string;
  readonly private: boolean;
  readonly errors: ReadonlyMap<string, WebFormFieldError>;
  /** The refused file, for the attachment error's sentence. */
  readonly fileName: string | null;
  readonly key: string;
}

export interface NewTicketView {
  readonly t: Translate;
  readonly locale: HcLocale;
  readonly action: string;
  readonly cancelHref: string;
  readonly csrf: string;
  readonly address: string;
  readonly form: NewTicketForm;
  readonly state: NewTicketState;
}

const fieldId = (field: string): string => `hd-nt-${field.replace(/[^a-z0-9_-]/gi, '-')}`;

/** The board's own sentences for the two fields it draws errors on; the generic ones for the rest. */
const errorText = (view: NewTicketView, field: string, code: WebFormFieldError): string => {
  const { t } = view;
  if (code === 'required' && field === 'subject') {
    return t('portal.newTicket.errorSubject');
  }
  if (code === 'required' && field === 'message') {
    return t('portal.newTicket.errorMessage');
  }
  if (field === 'department') {
    return t('portal.newTicket.errorDepartment');
  }
  switch (code) {
    case 'required':
      return t('portal.newTicket.errorRequired');
    case 'too_long':
      return t('portal.newTicket.errorTooLong');
    case 'too_many_files':
      return t('portal.ticket.files.too_many_files', {
        max: String(view.form.attachments?.max ?? 0),
      });
    case 'file_type':
    case 'file_too_large':
      return view.state.fileName === null
        ? t(`portal.ticket.files.${code}_any`)
        : t(`portal.ticket.files.${code}`, {
            name: `<bdi dir="ltr">${esc(view.state.fileName)}</bdi>`,
          });
    case 'email':
    case 'invalid':
      return t('portal.newTicket.errorInvalid');
  }
};

const errorLine = (id: string, html: string): string =>
  `<p class="hd-error" id="${id}" role="alert">${icon('alert', 14)}<span>${html}</span></p>`;

const label = (view: NewTicketView, field: PageField): string => {
  const { t } = view;
  // The board names the two built-in fields its own way; a custom field keeps the brand's label.
  const text =
    field.field === 'subject'
      ? t('portal.newTicket.subject')
      : field.field === 'message'
        ? t('portal.newTicket.message')
        : field.label;
  return esc(text);
};

const control = (view: NewTicketView, field: PageField): string => {
  const id = fieldId(field.field);
  const code = view.state.errors.get(field.field);
  const errorId = `${id}-error`;
  const value = view.state.values.get(field.field) ?? [];
  const current = value[0] ?? '';
  const name = esc(field.field);
  const attrs = `${field.required ? ' required' : ''}${code === undefined ? '' : ` aria-invalid="true" aria-describedby="${errorId}"`}`;
  const errorHtml =
    code === undefined ? '' : errorLine(errorId, esc(errorText(view, field.field, code)));
  const lab = `<label class="hd-label" for="${id}">${label(view, field)}</label>`;
  const { t } = view;

  switch (field.type) {
    case 'long_text':
      return `<div class="hd-field">${lab}<textarea class="hd-input hd-pt-text" id="${id}" name="${name}" rows="6" dir="auto"${attrs}>${esc(current)}</textarea>${errorHtml}</div>`;
    case 'select':
    case 'country': {
      // A country posts its code and is named in the page's language (M23-03).
      const choices =
        field.type === 'country'
          ? countryOptions(view.locale)
          : field.options.map((option) => ({ code: option, name: option }));
      const options = choices
        .map(
          ({ code, name: text }) =>
            `<option value="${esc(code)}"${code === current ? ' selected' : ''}>${esc(text)}</option>`,
        )
        .join('');
      return `<div class="hd-field">${lab}<select class="hd-input" id="${id}" name="${name}"${attrs}><option value="">${esc(t('portal.newTicket.choose'))}</option>${options}</select>${errorHtml}</div>`;
    }
    case 'multi_select': {
      const boxes = field.options
        .map(
          (option, index) =>
            `<label class="hd-pt-check"><input type="checkbox" id="${id}-${String(index)}" name="${name}" value="${esc(option)}"${value.includes(option) ? ' checked' : ''}><span>${esc(option)}</span></label>`,
        )
        .join('');
      // Focusable by script only: after an error, focus goes to the first refused field.
      return `<fieldset class="hd-field" id="${id}" tabindex="-1"${attrs}><legend class="hd-label">${label(view, field)}</legend>${boxes}${errorHtml}</fieldset>`;
    }
    case 'checkbox':
      return `<div class="hd-field"><label class="hd-pt-check"><input type="checkbox" id="${id}" name="${name}" value="on"${value.length > 0 ? ' checked' : ''}${attrs}><span>${label(view, field)}</span></label>${errorHtml}</div>`;
    default: {
      const kind =
        field.type === 'number'
          ? ' type="text" inputmode="decimal" dir="ltr"'
          : field.type === 'date'
            ? ' type="date"'
            : ' type="text" dir="auto"';
      return `<div class="hd-field">${lab}<input class="hd-input" id="${id}" name="${name}"${kind} value="${esc(current)}"${attrs}>${errorHtml}</div>`;
    }
  }
};

const departmentControl = (view: NewTicketView): string => {
  const { t, form, state } = view;
  if (form.departments.length < 2) {
    return '';
  }
  const code = state.errors.get('department');
  const options = form.departments
    .map(
      (department) =>
        `<option value="${esc(department.id)}"${department.id === state.department ? ' selected' : ''}>${esc(department.name)}</option>`,
    )
    .join('');
  return `<div class="hd-field"><label class="hd-label" for="hd-nt-department">${esc(t('portal.newTicket.department'))}</label><select class="hd-input" id="hd-nt-department" name="department" required${code === undefined ? '' : ' aria-invalid="true" aria-describedby="hd-nt-department-error"'}><option value=""${state.department === '' ? ' selected' : ''}>${esc(t('portal.newTicket.choose'))}</option>${options}</select>${code === undefined ? '' : errorLine('hd-nt-department-error', esc(errorText(view, 'department', code)))}</div>`;
};

const attachControl = (view: NewTicketView): string => {
  const { t, form } = view;
  if (form.attachments === null) {
    return '';
  }
  const code = view.state.errors.get('attachments');
  const described = ['hd-nt-files-hint', ...(code === undefined ? [] : ['hd-nt-files-error'])].join(
    ' ',
  );
  return `<div class="hd-field"><div class="hd-pt-attach"><label class="hd-button-secondary hd-button-lg hd-pt-attach-btn">${icon('paperclip', 16)}<span>${esc(t('portal.newTicket.attach'))}</span><input class="hd-pt-file-input" type="file" name="attachments" id="hd-nt-files"${form.attachments.max > 1 ? ' multiple' : ''} accept="${esc(form.attachments.accept.join(','))}" aria-describedby="${described}"${code === undefined ? '' : ' aria-invalid="true"'} data-files-label="${esc(t('portal.ticket.files.chosen', { names: '{names}' }))}"></label><span class="hd-pt-hint" id="hd-nt-files-hint">${esc(form.attachments.hint)}</span><span class="hd-pt-chosen" id="hd-nt-files-chosen" role="status"></span></div>${code === undefined ? '' : errorLine('hd-nt-files-error', errorText(view, 'attachments', code))}</div>`;
};

export const newTicketMain = (view: NewTicketView): string => {
  const { t, form, state } = view;
  const privateOption =
    form.privateOption === null
      ? ''
      : `<div class="hd-field"><label class="hd-pt-check"><input type="checkbox" name="private" value="on" id="hd-nt-private" aria-describedby="hd-nt-private-note"${state.private ? ' checked' : ''}><span>${esc(t('portal.newTicket.private'))}</span></label><p class="hd-pt-hint" id="hd-nt-private-note">${t('portal.newTicket.privateNote', { company: isolate(form.privateOption.company) })}</p></div>`;
  const about =
    form.about === null
      ? ''
      : `<p class="hd-pt-quiet">${t('portal.newTicket.about', { reference: isolate(form.about.reference) })}</p><input type="hidden" name="about" value="${esc(form.about.reference)}">`;
  return `<main class="hd-portal-page" id="hd-main" tabindex="-1"><div class="hd-pt-newticket"><a class="hd-pt-back" href="${esc(view.cancelHref)}">${icon('chevronLeft', 14, true)}${esc(t('portal.nav.tickets'))}</a>${heading(t('portal.newTicket.title'))}<form class="hd-pt-card hd-pt-newform" method="post" action="${esc(view.action)}" enctype="multipart/form-data" novalidate><input type="hidden" name="csrf" value="${esc(view.csrf)}"><input type="hidden" name="lang" value="${view.locale}"><input type="hidden" name="key" value="${esc(state.key)}">${about}${departmentControl(view)}${form.fields.map((field) => control(view, field)).join('')}${privateOption}${attachControl(view)}<div class="hd-pt-actions"><a class="hd-button-secondary hd-button-lg" href="${esc(view.cancelHref)}">${esc(t('portal.newTicket.cancel'))}</a><button class="hd-button hd-button-lg" type="submit">${esc(t('portal.newTicket.send'))}</button></div></form><p class="hd-pt-quiet">${t('portal.newTicket.replyTo', { email: isolate(view.address) })}</p></div></main>`;
};

/** The page when the portal shows no department: nothing to file into. */
export const newTicketUnavailableMain = (view: { t: Translate; listHref: string }): string => {
  const { t } = view;
  return `<main class="hd-portal-page" id="hd-main" tabindex="-1"><div class="hd-pt-newticket">${heading(t('portal.newTicket.unavailableTitle'))}<p class="hd-pt-quiet">${esc(t('portal.newTicket.unavailableBody'))}</p><a class="hd-button-secondary hd-button-lg" href="${esc(view.listHref)}">${esc(t('portal.nav.tickets'))}</a></div></main>`;
};

export const NEW_TICKET_CSS = `
.hd-pt-newticket { max-inline-size: 640px; display: flex; flex-direction: column; gap: 20px; }
.hd-pt-newform { inline-size: 100%; align-items: stretch; gap: 16px; padding: 24px; }
.hd-pt-check { min-block-size: 44px; display: flex; align-items: center; gap: 10px; font-size: 14px; cursor: pointer; }
.hd-pt-check input { inline-size: 20px; block-size: 20px; flex-shrink: 0; }
`;
