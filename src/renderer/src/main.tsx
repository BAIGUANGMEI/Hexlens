import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles/index.css'
import { App } from './App'
import { OverlayView } from './overlay/OverlayView'

const isOverlay = window.location.hash.startsWith('#/overlay')

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>{isOverlay ? <OverlayView /> : <App />}</React.StrictMode>
)
