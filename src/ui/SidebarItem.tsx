import { Icon } from './Icon'
import type { IconName } from './Icon'
import { Tooltip } from './Tooltip'

export function SidebarItem({ icon, label, active, compact, onClick }: { icon: IconName; label: string; active?: boolean; compact?: boolean; onClick: () => void }) {
  return <Tooltip label={label} enabled={Boolean(compact)}>{tip => <button type="button" aria-label={label} title={compact ? undefined : label} aria-describedby={tip} aria-current={active ? 'page' : undefined} onClick={onClick} className={`flex min-h-9 w-full items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-lg text-[13.5px] transition-colors phone:min-h-11 phone:text-sm ${compact ? 'justify-center px-0' : 'justify-start px-3'} ${active ? 'bg-accent-soft font-medium text-accent' : 'text-muted hover:bg-hover hover:text-fg'}`}><Icon name={icon} size={17} />{!compact && <span className="truncate">{label}</span>}</button>}</Tooltip>
}
