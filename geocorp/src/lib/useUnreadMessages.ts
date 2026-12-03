import { useEffect, useState } from 'react'
import { subscribeSession } from './auth'
import { subscribeSocial, unreadCount } from './localSocial'

export function useUnreadMessages() {
  const [count, setCount] = useState(unreadCount)
  useEffect(() => {
    const refresh = () => setCount(unreadCount())
    refresh()
    const social = subscribeSocial(refresh), session = subscribeSession(refresh)
    return () => { social(); session() }
  }, [])
  return count
}
