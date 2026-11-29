/**
 * UserMenu.tsx — conta do usuário integrada ao shell (Clerk UserButton).
 *
 * Substitui o avatar de iniciais customizado: usa o `UserButton` do Clerk, que já
 * traz o menu de conta (gerenciar perfil, sair) de forma nativa, com a aparência
 * Sompo aplicada globalmente via `sompoClerkAppearance` (main.tsx). Aqui só
 * ajustamos o tamanho do avatar para o shell (32px) e reforçamos o raio do card
 * do popover com o raio de card da marca.
 */
import { UserButton } from '@clerk/react'

export function UserMenu({ size = 32 }: { size?: number }) {
  return (
    <UserButton
      appearance={{
        elements: {
          userButtonAvatarBox: { width: size, height: size },
          userButtonPopoverCard: { borderRadius: '15px', boxShadow: 'var(--shadow-card)' },
        },
      }}
    />
  )
}
