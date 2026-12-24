import type {
  Brand,
  CustomFieldDef,
  CustomFieldOptionRename,
  CustomFieldTarget,
} from '@helpdock/schemas';

/**
 * Set before the app loads, it swaps the fixture's contact fields (M23): `board`
 * is the brand of `Admin/Contact-Form`, `none` a brand with no contact fields.
 * Browser tests and screenshots use it rather than building five fields by hand.
 */
export const MOCK_CONTACT_FIELDS_STORAGE = 'helpdock.mock.contactFields';

export type MockRenameListener = (
  target: CustomFieldTarget,
  key: string,
  renames: readonly CustomFieldOptionRename[],
) => void;

/** A stored value after its field's options were renamed. */
export const renamedValue = (
  value: unknown,
  renames: readonly CustomFieldOptionRename[],
): unknown => {
  const to = new Map(renames.map((rename) => [rename.from, rename.to]));
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? (to.get(item) ?? item) : item));
  }

  return typeof value === 'string' ? (to.get(value) ?? value) : value;
};

/** Which fixture was asked for, when one was. */
export const contactFieldScenario = (): string | null => {
  try {
    return globalThis.localStorage?.getItem(MOCK_CONTACT_FIELDS_STORAGE) ?? null;
  } catch {
    return null;
  }
};

const contactField = (
  suffix: string,
  sortOrder: number,
  field: Pick<CustomFieldDef, 'key' | 'label' | 'labelAr' | 'type'> & Partial<CustomFieldDef>,
): CustomFieldDef => ({
  id: `0192c3f0-1a2b-7c3d-8e4f-0000000002${suffix}`,
  target: 'contact',
  options: [],
  optionCodes: {},
  required: false,
  requiredToClose: false,
  agentVisible: true,
  pinned: false,
  sortOrder,
  ...field,
});

const NAMED_CENTERS: readonly (readonly [string, string])[] = [
  ['Cairo center', 'CAI'],
  ['Alexandria center', 'ALX'],
  ['Giza center', 'GIZ'],
  ['Mansoura center', 'MNS'],
  ['Luxor center', 'LXR'],
];

/** The board's 64 centers: the named ones and numbered ones after them. */
const CENTERS: readonly (readonly [string, string])[] = [
  ...NAMED_CENTERS,
  ...Array.from({ length: 64 - NAMED_CENTERS.length }, (_unused, index): [string, string] => [
    `Branch ${String(index + 6)}`,
    `B${String(index + 6)}`,
  ]),
];

const boardFields = (): CustomFieldDef[] => [
  contactField('11', 0, {
    key: 'pilgrim_number',
    label: 'Pilgrim number',
    labelAr: 'رقم الحاج',
    type: 'text',
  }),
  contactField('12', 1, {
    key: 'nationality',
    label: 'Nationality',
    labelAr: 'الجنسية',
    type: 'country',
    required: true,
  }),
  contactField('13', 2, {
    key: 'center',
    label: 'Center',
    labelAr: 'المركز',
    type: 'select',
    options: CENTERS.map(([name]) => name),
    optionCodes: Object.fromEntries(CENTERS),
  }),
];

export const seedContactFieldScenario = (fields: CustomFieldDef[]): CustomFieldDef[] => {
  const chosen = contactFieldScenario();
  if (chosen !== 'board' && chosen !== 'none') {
    return fields;
  }
  const others = fields.filter((field) => field.target !== 'contact');

  return chosen === 'board' ? [...others, ...boardFields()] : others;
};

export const seedContactFieldBrand = (brand: Brand): Brand =>
  contactFieldScenario() === 'board'
    ? {
        ...brand,
        settings: {
          ...brand.settings,
          customerIdLabel: { en: 'Passport number', ar: 'رقم الجواز' },
        },
      }
    : brand;
