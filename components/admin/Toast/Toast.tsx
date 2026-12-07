'use client'

import { useState, useCallback, memo, createContext, useContext } from 'react'
import { X } from 'lucide-react'
import type { Toast, ToastType } from '@/types/admin'
import styles from './Toast.module.css'

export function useToast() {
  const [toasts, setToasts] = useState<Toast[]>([])
  
  const addToast = useCallback((type: ToastType, title: string, message?: string) => {
    const id = Math.random().toString(36).substring(7)
    setToasts(prev => [...prev, { id, type, title, message }])
    
    // Auto-remove après 4s
    setTimeout(() => {
      setToasts(prev => prev.map(t => t.id === id ? { ...t, leaving: true } : t))
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id))
      }, 250)
    }, 4000)
    
    return id
  }, [])
  
  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.map(t => t.id === id ? { ...t, leaving: true } : t))
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id))
    }, 250)
  }, [])
  
  return { toasts, addToast, removeToast }
}

/** Tone of the pixel in front of the title: Rouille only for an error or a warning */
const TONE: Record<ToastType, string> = {
  error: styles.signal,
  warning: styles.signal,
  success: '',
  info: styles.info,
}

export const ToastContainer = memo(function ToastContainer({ 
  toasts, 
  removeToast 
}: { 
  toasts: Toast[]
  removeToast: (id: string) => void 
}) {
  // Always rendered, so that screen readers announce each new message
  return (
    <div className={styles.container} role="status" aria-live="polite">
      {toasts.map(toast => (
        <div
          key={toast.id}
          className={`${styles.toast} ${TONE[toast.type]} ${toast.leaving ? styles.leaving : ''}`}
        >
          <span className={styles.pixel} aria-hidden="true" />
          <div className={styles.content}>
            <p className={styles.title}>{toast.title}</p>
            {toast.message && <p className={styles.message}>{toast.message}</p>}
          </div>
          <button type="button" className={styles.close} onClick={() => removeToast(toast.id)} aria-label="Fermer le message">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
})

// Context pour partager le toast entre composants
export const ToastContext = createContext<{
  addToast: (type: ToastType, title: string, message?: string) => string
} | null>(null)

export const useAdminToast = () => {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useAdminToast must be used within AdminPageV2')
  return ctx
}
