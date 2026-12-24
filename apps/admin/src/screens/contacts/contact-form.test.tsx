import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../app/routes.tsx';
import { MOCK_CONTACT_MONA, MockContactsApi } from '../../contacts/mock-api.js';
import { renderApp } from '../../test/render.tsx';
import { signedInMockApis } from '../../test/signed-in.js';
import { MockTicketingApi } from '../../ticketing/mock-api.js';
import { MOCK_CONTACT_FIELDS_STORAGE } from '../../ticketing/mock-contact-fields.js';

/**
 * The contact form with the brand's fields (M23-01, M23-05), against the fields
 * of the board: a text field, a required country and a long list with codes.
 */

afterEach(() => {
  localStorage.removeItem(MOCK_CONTACT_FIELDS_STORAGE);
});

const renderBoard = async (path: string, ticketing?: MockTicketingApi) => {
  localStorage.setItem(MOCK_CONTACT_FIELDS_STORAGE, 'board');
  const { auth, staff } = await signedInMockApis();
  const fields = ticketing ?? new MockTicketingApi();
  const contacts = new MockContactsApi(undefined, fields);
  const create = vi.spyOn(contacts, 'createContact');
  const update = vi.spyOn(contacts, 'updateContact');
  const rendered = renderApp(<AppRoutes />, {
    authApi: auth,
    staffApi: staff,
    ticketingApi: fields,
    contactsApi: contacts,
    initialEntries: [path],
  });

  return { ...rendered, create, update };
};

const openCreate = async () => {
  const rendered = await renderBoard('/contacts/new');
  const dialog = await screen.findByRole('dialog', { name: 'New contact' });
  await within(dialog).findByRole('region', { name: 'More details' });

  return { ...rendered, dialog };
};

const openEdit = async () => {
  const rendered = await renderBoard(`/contacts/${MOCK_CONTACT_MONA}`);
  await rendered.user.click(await screen.findByRole('button', { name: 'Edit' }));
  const dialog = await screen.findByRole('dialog', { name: 'Edit Mona Khalil' });
  await within(dialog).findByRole('region', { name: 'More details' });

  return { ...rendered, dialog };
};

describe('creating a contact', () => {
  it('stops on a missing required field, says so under it and moves focus there', async () => {
    const { user, dialog, create } = await openCreate();

    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Huda Saleh');
    await user.click(within(dialog).getByRole('button', { name: 'Create contact' }));

    expect(within(dialog).getByText('Choose a country to create the contact.')).toBeInTheDocument();
    const nationality = within(dialog).getByRole('combobox', { name: 'Nationality (required)' });
    expect(nationality).toHaveFocus();
    expect(nationality).toHaveAttribute('aria-invalid', 'true');
    expect(create).not.toHaveBeenCalled();
  });

  it('sends the values that were filled in, by key', async () => {
    const { user, dialog, create } = await openCreate();

    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Huda Saleh');
    await user.type(within(dialog).getByRole('textbox', { name: 'Pilgrim number' }), '1447-1');
    await user.type(
      within(dialog).getByRole('combobox', { name: 'Nationality (required)' }),
      'مصر',
    );
    await user.click(await screen.findByRole('option', { name: /Egypt/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Create contact' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ custom: { pilgrim_number: '1447-1', nationality: 'EG' } }),
      );
    });
  });

  it('names the identifier field by the brand’s label', async () => {
    const { dialog } = await openCreate();

    expect(
      await within(dialog).findByRole('textbox', { name: 'Passport number' }),
    ).toBeInTheDocument();
  });
});

describe('the brand’s name for Customer id', () => {
  it('is what the identifier kind is called too', async () => {
    const { user, dialog } = await openCreate();

    await user.click(within(dialog).getByRole('combobox', { name: 'Identifier kind' }));

    expect(await screen.findByRole('option', { name: 'Passport number' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Customer id' })).not.toBeInTheDocument();
  });
});

describe('editing a contact', () => {
  it('sends only the key that changed, null for a cleared one', async () => {
    const { user, dialog, update } = await openEdit();

    await user.clear(within(dialog).getByRole('textbox', { name: 'Pilgrim number' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith(
        expect.any(String),
        MOCK_CONTACT_MONA,
        expect.objectContaining({ custom: { pilgrim_number: null } }),
      );
    });
  });

  it('says nothing about the fields when none of them changed', async () => {
    const { user, dialog, update } = await openEdit();

    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(update.mock.calls[0]?.[2]).not.toHaveProperty('custom');
  });
});

class NoFields extends MockTicketingApi {
  override async customFields(): ReturnType<MockTicketingApi['customFields']> {
    throw new Error('unreachable');
  }
}

describe('when the fields cannot be read', () => {
  it('keeps the built-in fields usable and says what is missing', async () => {
    await renderBoard('/contacts/new', new NoFields());
    const dialog = await screen.findByRole('dialog', { name: 'New contact' });

    expect(await within(dialog).findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(
      'could not be loaded',
    );
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toBeEnabled();
  });
});

describe('a field agents do not see', () => {
  class HiddenCenter extends MockTicketingApi {
    override async customFields(...args: Parameters<MockTicketingApi['customFields']>) {
      const list = await super.customFields(...args);

      return {
        ...list,
        fields: list.fields.map((field) =>
          field.key === 'center' ? { ...field, agentVisible: false } : field,
        ),
      };
    }
  }

  it.each([
    ['admin', 'in the form', 1],
    ['agent', 'left out of the form', 0],
  ] as const)('is, for an %s, %s', async (role, _reads, shown) => {
    localStorage.setItem(MOCK_CONTACT_FIELDS_STORAGE, 'board');
    const { auth, staff } = await signedInMockApis();
    const session = await auth.me();
    if (session === null) {
      throw new Error('signed in above');
    }
    vi.spyOn(auth, 'me').mockResolvedValue({ ...session, user: { ...session.user, role } });
    renderApp(<AppRoutes />, {
      authApi: auth,
      staffApi: staff,
      ticketingApi: new HiddenCenter(),
      initialEntries: ['/contacts/new'],
    });
    const dialog = await screen.findByRole('dialog', { name: 'New contact' });
    await within(dialog).findByRole('textbox', { name: 'Pilgrim number' });

    expect(within(dialog).queryAllByRole('combobox', { name: 'Center' })).toHaveLength(shown);
  });
});

describe('the details card (M23-05)', () => {
  it('prints the values by name under the brand’s labels', async () => {
    await renderBoard(`/contacts/${MOCK_CONTACT_MONA}`);

    expect(await screen.findByText('Passport number')).toBeInTheDocument();
    expect(await screen.findByText('Egypt')).toBeInTheDocument();
    expect(screen.getByText('Cairo center')).toBeInTheDocument();
    expect(screen.getByText('CAI')).toBeInTheDocument();
  });
});
