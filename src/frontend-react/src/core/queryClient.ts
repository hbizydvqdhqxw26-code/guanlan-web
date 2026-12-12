import {environmentManager, QueryClient} from '@tanstack/react-query'

// The workbench is a client, including the headless Node tests that exercise its polling.
environmentManager.setIsServer(() => false)

export const queryClient = new QueryClient()

queryClient.setQueryDefaults(['feed'], {
  gcTime: Infinity,
  networkMode: 'always',
  refetchOnMount: false,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
  structuralSharing: false, // FeedState keeps the original projection and error identities.
})
