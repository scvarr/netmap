import type { CableCharacteristics } from './library-api';
import type { LibraryCopy } from './library-i18n';

export function opticalModeLabel(value: string, copy: LibraryCopy) {
  if (value === 'UNKNOWN') return copy.opticalUnknown;
  if (value === 'NOT_APPLICABLE') return copy.opticalNotApplicable;
  return value;
}

export function cableModeLabel(cable: CableCharacteristics, copy: LibraryCopy) {
  return opticalModeLabel(cable.medium === 'COPPER' ? 'NOT_APPLICABLE' : cable.fiber_type ?? 'UNKNOWN', copy);
}
