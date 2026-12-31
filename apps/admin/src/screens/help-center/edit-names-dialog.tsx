import type {
  HcCategory,
  HcCategoryUpdateRequest,
  HcSection,
  HcStructure,
} from '@helpdock/schemas';
import type { ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { nameIn } from './article-rows.js';
import { NamesDialog } from './names-dialog.tsx';
import { useHelpCenter, useReaderLocale, useStructureChange } from './use-help-center.js';

/** A category or a section, as `?edit=` names it: `category:<id>`. */
export interface EditTarget {
  readonly kind: 'category' | 'section';
  readonly id: string;
}

export const editTargetOf = (value: string | null): EditTarget | null => {
  const [kind, id] = (value ?? '').split(':');

  return (kind === 'category' || kind === 'section') && id ? { kind, id } : null;
};

/** The dialog that renames a category or section in every language of the brand. */
export function EditNamesDialog({
  structure,
  target,
  onClose,
}: {
  readonly structure: HcStructure;
  readonly target: EditTarget;
  onClose(): void;
}): ReactNode {
  const t = useT();
  const locale = useReaderLocale();
  const { brand, api } = useHelpCenter();
  const category = structure.categories.find((row) => row.id === target.id);
  const found =
    target.kind === 'category' ? category : structure.sections.find((row) => row.id === target.id);
  const save = useStructureChange<HcCategoryUpdateRequest, HcCategory | HcSection>(
    (request) =>
      target.kind === 'category'
        ? api.updateCategory(brand.id, target.id, request)
        : api.updateSection(brand.id, target.id, request.names ? { names: request.names } : {}),
    (request) =>
      t('helpCenter:toast.renamed', { name: nameIn(request.names ?? { en: '', ar: '' }, locale) }),
  );

  if (found === undefined) {
    return null;
  }

  return (
    <NamesDialog
      key={`${target.kind}:${target.id}`}
      open
      title={t(`helpCenter:tree.edit.${target.kind}`)}
      body={t('helpCenter:tree.dialog.body')}
      busy={save.isPending}
      initial={{ names: found.names, descriptions: category?.descriptions }}
      withDescription={target.kind === 'category'}
      confirmLabel={t('helpCenter:tree.edit.save')}
      onClose={onClose}
      onSubmit={(names, descriptions) => {
        save.mutate({ names, ...(descriptions === undefined ? {} : { descriptions }) });
        onClose();
      }}
    />
  );
}
