import type { HangarVehicle } from './homeLobbyDomains'
import { el } from './localizedDom'

export function lobbySvg(viewBox: string, markup: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  // Markup comes from the static lobby artwork.
  svg.innerHTML = markup
  return svg
}

export function vehicleArtwork(artwork: HangarVehicle['artwork']): HTMLImageElement {
  const image = el('img', undefined)
  image.src = artwork.src
  image.alt = ''
  return image
}
