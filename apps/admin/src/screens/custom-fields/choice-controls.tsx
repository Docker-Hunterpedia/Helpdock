import type { CustomFieldDef } from '@helpdock/schemas';
import type { ReactNode } from 'react';
import { useT } from '../../app/i18n.js';
import { usePreferences } from '../../app/providers.tsx';
import { countryChoices, optionChoices } from '../../custom-fields/choices.js';
import { SearchableMultiSelect, SearchableSelect } from '../../ui/searchable-select.tsx';

/** The Country select (M23-03): names in the reader's language, the code at the end. */
export function CountrySelect({
  value,
  ...props
}: {
  readonly id: string;
  readonly label?: string | undefined;
  readonly value: string;
  readonly disabled?: boolean | undefined;
  readonly invalid?: boolean | undefined;
  readonly describedBy?: string | undefined;
  onChange(next: string): void;
}): ReactNode {
  const t = useT();
  const { locale } = usePreferences();

  return (
    <SearchableSelect
      {...props}
      value={value}
      choices={countryChoices(locale)}
      placeholder={t('common:list.chooseCountry')}
    />
  );
}

interface FieldChoiceProps {
  readonly def: Pick<CustomFieldDef, 'options' | 'optionCodes'>;
  readonly id: string;
  readonly label?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly invalid?: boolean | undefined;
  readonly describedBy?: string | undefined;
}

/** The searchable option select of a choice field (M23-04). */
export function OptionSelect({
  def,
  value,
  ...props
}: FieldChoiceProps & { readonly value: string; onChange(next: string): void }): ReactNode {
  const t = useT();

  return (
    <SearchableSelect
      {...props}
      value={value}
      choices={optionChoices(def)}
      placeholder={t('common:list.chooseOption')}
      caption={t('common:list.optionCount', { count: def.options.length })}
    />
  );
}

export function OptionMultiSelect({
  def,
  values,
  ...props
}: FieldChoiceProps & {
  readonly values: readonly string[];
  onChange(next: string[]): void;
}): ReactNode {
  const t = useT();

  return (
    <SearchableMultiSelect
      {...props}
      values={values}
      choices={optionChoices(def)}
      placeholder={t('common:list.chooseOption')}
      caption={t('common:list.optionCount', { count: def.options.length })}
    />
  );
}
