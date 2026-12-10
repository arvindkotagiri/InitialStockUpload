import type { ReactNode } from 'react'

interface PrimaryButtonProps {
  children: ReactNode
  disabled?: boolean
  type?: 'button' | 'submit'
  onClick?: () => void
}

export function PrimaryButton({
  children,
  disabled = false,
  type = 'button',
  onClick,
}: PrimaryButtonProps) {
  return (
    <button className="primary-button" type={type} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  )
}
