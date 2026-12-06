import React from 'react'
import ReactDOM from 'react-dom/client'
import './styles/index.css'
import { App } from './App'
import { OverlayView } from './overlay/OverlayView'
import { CaptureWorkerView } from './capture/CaptureWorkerView'

const hash = window.location.hash
const isOverlay = hash.startsWith('#/overlay')
const isCapture = hash.startsWith('#/capture')

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    {isOverlay ? <OverlayView /> : isCapture ? <CaptureWorkerView /> : <App />}
  </React.StrictMode>
)
