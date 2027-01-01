import { useState, useEffect, useCallback, useRef } from 'react'
import api from '../services/api'

export interface RecentItem {
  label: string
  to: string
  icon: string
}

export interface UserPreferences {
  theme: 'light' | 'dark' | 'system'
  recentItemsCount: number
  recentItems: RecentItem[]
  /** Blocos do Início na ordem escolhida (chave `A`); ausente = padrão. Ver `components/home/blocos.ts`. */
  homeLayouts: { A?: string[] }
}

const DEFAULT_PREFS: UserPreferences = {
  theme: 'system',
  recentItemsCount: 5,
  recentItems: [],
  homeLayouts: {},
}

function getLocalKey(): string {
  try {
    const user = JSON.parse(localStorage.getItem('user') || '{}')
    return `user_prefs_${user.id || 'anon'}`
  } catch {
    return 'user_prefs_anon'
  }
}

/**
 * Mescla `partial` sobre `DEFAULT_PREFS` sem deixar `null`/`undefined`
 * sobrescrever um default válido — protege contra respostas antigas da
 * API (ou cache local) salvas antes de uma coluna nova ganhar valor
 * (ex.: `home_layouts` NULL em preferências criadas antes da migration
 * que a adicionou vira `null` na resposta, não `{}`). Chaves fora de
 * `DEFAULT_PREFS` são descartadas, o que limpa preferências desativadas
 * que ainda estejam no cache local.
 */
function withDefaults(partial: Partial<UserPreferences>): UserPreferences {
  const merged = { ...DEFAULT_PREFS }
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof UserPreferences)[]) {
    const value = partial[key]
    if (value !== null && value !== undefined) {
      (merged as Record<string, unknown>)[key] = value
    }
  }
  return merged
}

function readLocal(): UserPreferences {
  try {
    const raw = localStorage.getItem(getLocalKey())
    if (!raw) return DEFAULT_PREFS
    return withDefaults(JSON.parse(raw))
  } catch {
    return DEFAULT_PREFS
  }
}

function saveLocal(prefs: UserPreferences) {
  try {
    localStorage.setItem(getLocalKey(), JSON.stringify(prefs))
  } catch { /* noop */ }
}

/** Aplica o tema (dark/light/system) no documento e sincroniza com useTheme */
function applyThemePref(theme: string) {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark)
  document.documentElement.classList.toggle('dark', isDark)
  // Sincroniza com a chave que useTheme usa no localStorage
  try {
    const user = JSON.parse(localStorage.getItem('user') || '{}')
    const key = `theme_${user.id || 'anon'}`
    localStorage.setItem(key, isDark ? 'dark' : 'light')
  } catch { /* noop */ }
}

export function useUserPreferences() {
  const [prefs, setPrefs] = useState<UserPreferences>(readLocal)
  const [loading, setLoading] = useState(true)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Load from API on mount — aplica tema
  useEffect(() => {
    api.get('/tenant/preferences')
      .then(res => {
        const merged = withDefaults(res.data)
        setPrefs(merged)
        saveLocal(merged)
        applyThemePref(merged.theme)
      })
      .catch(() => {
        // Fallback to local — ainda aplica preferências salvas
        applyThemePref(readLocal().theme)
      })
      .finally(() => setLoading(false))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    applyThemePref(prefs.theme)
  }, [prefs.theme])

  /** Update preferences with debounced API save */
  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs(prev => {
      const next = { ...prev, ...patch }
      saveLocal(next)

      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => {
        api.put('/tenant/preferences', next).catch(() => { /* silent */ })
      }, 600)

      return next
    })
  }, [])

  /** Track a recently accessed item (deduplicated, capped by recentItemsCount) */
  const trackRecentItem = useCallback((item: RecentItem) => {
    setPrefs(prev => {
      const filtered = prev.recentItems.filter(r => r.to !== item.to)
      const updated = [item, ...filtered].slice(0, prev.recentItemsCount)
      const next = { ...prev, recentItems: updated }
      saveLocal(next)

      api.patch('/tenant/preferences/recent', { item, maxCount: prev.recentItemsCount })
        .catch(() => { /* silent */ })

      return next
    })
  }, [])

  return { prefs, loading, updatePrefs, trackRecentItem }
}
