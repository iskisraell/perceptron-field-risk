/**
 * FarmContext.tsx — escopo "fazenda atual" do shell (sem store global).
 *
 * Provider no AppShell full, apenas assinado. Os números vêm de
 * `GET /api/farms` real. Se vazio/sem escopo, a UI trata "sem escopo"
 * (nunca fabrica nome de fazenda).
 */
import { useAuth } from '@clerk/react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { apiClient, isApiError, type Farm } from '../../lib/api'

const STORAGE_KEY = 'sompo.currentFarmId'

export interface FarmContextValue {
  farms: Farm[]
  loading: boolean
  error: string | null
  currentFarmId: string | null
  setCurrentFarmId: (id: string) => void
  currentFarm: Farm | null
  /**
   * Filtro de fazenda compartilhado entre as visões do proprietário (Visão Geral,
   * Investigação de Risco). 'ALL' = todas as fazendas. Evita ter um filtro
   * independente em cada página — muda em um lugar, reflete em todos.
   */
  viewFarmId: string
  setViewFarmId: (id: string) => void
  clearViewFarmFilter: () => void
  /**
   * Rótulo do escopo hoje em tela: "Todas as fazendas" quando `viewFarmId`
   * é 'ALL', senão o nome da fazenda filtrada. É o que o Header/MobileTopBar
   * mostram — muda junto com o filtro de Visão Geral/Investigação de Risco em
   * vez de ficar preso à `currentFarm` (escopo fixo do Wizard/vistoria).
   */
  viewFarmLabel: string
}

const FarmContext = createContext<FarmContextValue | null>(null)

export function FarmProvider({ children }: { children: ReactNode }) {
  const { isSignedIn } = useAuth()
  const [farms, setFarms] = useState<Farm[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [currentFarmId, setCurrentFarmIdState] = useState<string | null>(null)
  const [viewFarmId, setViewFarmIdState] = useState('ALL')
  const [viewFarmTouched, setViewFarmTouched] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!isSignedIn) {
      setLoading(false)
      setFarms([])
      setCurrentFarmIdState(null)
      return
    }

    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const page = await apiClient.farms.list({ pageSize: 100 })
        if (cancelled) return
        setFarms(page.data)
        // Preferência de UI persistida: só vale se ainda pertence à lista.
        let saved: string | null = null
        try {
          const stored = localStorage.getItem(STORAGE_KEY)
          if (stored && page.data.some((farm) => farm.id === stored)) saved = stored
        } catch {
          // storage indisponível — a preferência é perdida, sem quebrar a UI.
        }
        setCurrentFarmIdState(saved ?? page.data[0]?.id ?? null)
      } catch (err) {
        if (cancelled) return
        setError(isApiError(err) ? err.message : 'Não foi possível carregar as fazendas.')
        setCurrentFarmIdState(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [isSignedIn])

  const setCurrentFarmId = useCallback((id: string) => {
    setCurrentFarmIdState(id)
    try {
      localStorage.setItem(STORAGE_KEY, id)
    } catch {
      // storage indisponível — preferência perdida, estado segue em memória.
    }
  }, [])

  // Sincroniza o filtro compartilhado com a fazenda atual assim que ela carrega
  // (currentFarmId chega null no primeiro render) — mas só até a pessoa mexer
  // no filtro na mão, senão a escolha dela seria sobrescrita.
  useEffect(() => {
    if (viewFarmTouched || !currentFarmId) return
    setViewFarmIdState(currentFarmId)
  }, [currentFarmId, viewFarmTouched])

  const setViewFarmId = useCallback((id: string) => {
    setViewFarmTouched(true)
    setViewFarmIdState(id)
  }, [])

  const clearViewFarmFilter = useCallback(() => {
    setViewFarmTouched(true)
    setViewFarmIdState('ALL')
  }, [])

  const currentFarm = useMemo(
    () => farms.find((farm) => farm.id === currentFarmId) ?? null,
    [farms, currentFarmId],
  )

  const viewFarmLabel = useMemo(() => {
    if (viewFarmId === 'ALL') return 'Todas as fazendas'
    return farms.find((farm) => farm.id === viewFarmId)?.name ?? currentFarm?.name ?? ''
  }, [viewFarmId, farms, currentFarm])

  const value = useMemo(
    () => ({ farms, loading, error, currentFarmId, setCurrentFarmId, currentFarm, viewFarmId, setViewFarmId, clearViewFarmFilter, viewFarmLabel }),
    [farms, loading, error, currentFarmId, setCurrentFarmId, currentFarm, viewFarmId, setViewFarmId, clearViewFarmFilter, viewFarmLabel],
  )

  return <FarmContext.Provider value={value}>{children}</FarmContext.Provider>
}

export function useFarm(): FarmContextValue {
  const ctx = useContext(FarmContext)
  if (!ctx) throw new Error('useFarm deve ser usado dentro de <FarmProvider>.')
  return ctx
}
