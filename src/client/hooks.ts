import { useEffect, useState } from 'react'
import type { StoreLike } from './types'

export function useStoreValue<T>(store: StoreLike<T>): T {
  const [snap, setSnap] = useState<T>(store.getSnapshot())
  useEffect(() => {
    const update = (): void => setSnap(store.getSnapshot())
    update()
    return store.subscribe(update)
  }, [store])
  return snap
}
