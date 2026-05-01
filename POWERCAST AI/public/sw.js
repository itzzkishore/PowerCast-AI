// Powercast AI - Service Worker (PWA offline support)
// Converted from sw.ts to sw.js — browsers cannot execute TypeScript directly.
// This file is registered in app/layout.tsx via navigator.serviceWorker.register('/sw.js')

const CACHE_NAME = "powercast-ai-v1"
const URLS_TO_CACHE = ["/", "/manifest.json"]

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(URLS_TO_CACHE).catch((err) => {
        // Don't fail install if caching fails
        console.warn("SW: Cache population failed", err)
      })
    })
  )
  // Activate immediately without waiting for old SW to be replaced
  self.skipWaiting()
})

self.addEventListener("fetch", (event) => {
  // Only handle GET requests
  if (event.request.method !== "GET") {
    return
  }

  // Skip cross-origin requests and API calls (always fetch fresh)
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse
      }

      return fetch(event.request).then((networkResponse) => {
        if (
          !networkResponse ||
          networkResponse.status !== 200 ||
          networkResponse.type !== "basic"
        ) {
          return networkResponse
        }

        // Cache the new response for future use
        const responseToCache = networkResponse.clone()
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache)
        })

        return networkResponse
      })
    })
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      )
    })
  )
  // Take control of all pages immediately
  self.clients.claim()
})
