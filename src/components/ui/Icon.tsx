/**
 * Icon.tsx — ícones do Google Material Symbols (outlined).
 * Carregado via Google Fonts no index.html. Uso: <Icon name="check" />.
 */
import { type HTMLAttributes } from 'react'

export type IconName =
  | 'arrow_forward'
  | 'arrow_back'
  | 'add'
  | 'check'
  | 'check_circle'
  | 'close'
  | 'search'
  | 'filter_list'
  | 'history'
  | 'refresh'
  | 'cloud_off'
  | 'wifi'
  | 'gps_fixed'
  | 'photo_camera'
  | 'visibility'
  | 'verified'
  | 'qr_code'
  | 'dark_mode'
  | 'light_mode'
  | 'settings'
  | 'delete'
  | 'warning'
  | 'error'
  | 'info'
  | 'sync'
  | 'chevron_right'
  | 'chevron_left'
  | 'expand_more'
  | 'open_in_new'
  | 'swap_horiz'
  | 'monitoring'
  | 'verified'
  | 'home'
  | 'list_alt'
  | 'agriculture'
  | 'health_and_safety'
  | 'event_upcoming'
  | 'timeline'
  | 'show_chart'
  | 'trending_up'
  | 'trending_down'
  | 'trending_flat'
  | 'remove'
  | 'south'
  | 'notifications_active'
  | 'schedule'
  | 'speed'
  | 'pause'
  | 'play_arrow'
  | 'fact_check'
  | 'grid_view'
  | 'terminal'
  | 'verified_user'
  | 'business'
  | 'analytics'
  | 'assignment'
  | 'build'
  | 'flag'
  | 'gavel'
  | 'photo_library'
  | 'priority_high'
  | 'psychology'
  | 'public'
  | 'rule'

export function Icon({
  name,
  className = '',
  ...rest
}: { name: IconName | string; className?: string } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      aria-hidden="true"
      className={`material-symbols-outlined select-none leading-none ${className}`}
      {...rest}
    >
      {name}
    </span>
  )
}
