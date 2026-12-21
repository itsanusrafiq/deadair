import '@fontsource-variable/archivo/wdth.css'
import { render } from 'preact'
import { App } from './ui/App'
import './ui/app.css'

render(<App />, document.getElementById('app')!)

if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {})
}
