import Icon from './Icon';

const ICONS = { all: 'list', offline: 'pin', online: 'globe' };

export default function FormatIcon({ name, size = 18 }) {
  return ICONS[name] ? <Icon name={ICONS[name]} size={size} className="format-svg" /> : null;
}
