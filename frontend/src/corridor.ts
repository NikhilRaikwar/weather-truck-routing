import { MercatorCoordinate } from 'maplibre-gl'
import { riskColors } from './model'
import type { Heatmap, Point } from './model'

const palette = riskColors.map((hex) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)))

export function makeCorridor(data: Heatmap) {
  const { step, points } = data
  const longitudes = points.map(({ point }) => point[0])
  const latitudes = points.map(({ point }) => point[1])
  const west = Math.max(-180, Math.min(...longitudes) - step)
  const east = Math.min(180, Math.max(...longitudes) + step)
  const north = Math.min(85, Math.max(...latitudes) + step)
  const south = Math.max(-85, Math.min(...latitudes) - step)
  const coordinates: [Point, Point, Point, Point] = [[west, north], [east, north], [east, south], [west, south]]
  const top = MercatorCoordinate.fromLngLat([west, north]).y
  const bottom = MercatorCoordinate.fromLngLat([east, south]).y
  const aspect = (east - west) / 360 / (bottom - top)
  const width = Math.max(36, Math.round(224 * Math.min(aspect, 1)))
  const height = Math.max(36, Math.round(224 / Math.max(aspect, 1)))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')!
  const frame = context.createImageData(width, height)
  const grid = new Map(points.map(({ point: [lon, lat] }, index) => [
    `${Math.round(lon / step)},${Math.round(lat / step)}`, index,
  ]))

  // Cache each pixel's four grid neighbors. Scrubbing only re-weights level values.
  const indices = new Int16Array(width * height * 4).fill(-1)
  const weights = new Float32Array(indices.length)
  for (let y = 0; y < height; y++) {
    const latitude = new MercatorCoordinate(0, top + (bottom - top) * (y / (height - 1))).toLngLat().lat / step
    for (let x = 0; x < width; x++) {
      const longitude = (west + (east - west) * (x / (width - 1))) / step
      const col = Math.floor(longitude)
      const row = Math.floor(latitude)
      const dx = longitude - col
      const dy = latitude - row
      const pixel = (y * width + x) * 4
      for (let corner = 0; corner < 4; corner++) {
        const right = corner & 1
        const upper = corner >> 1
        indices[pixel + corner] = grid.get(`${col + right},${row + upper}`) ?? -1
        weights[pixel + corner] = (right ? dx : 1 - dx) * (upper ? dy : 1 - dy)
      }
    }
  }

  function draw(hour: number) {
    const pixels = frame.data
    for (let pixel = 0; pixel < pixels.length; pixel += 4) {
      let total = 0
      let coverage = 0
      for (let corner = 0; corner < 4; corner++) {
        const level = points[indices[pixel + corner]]?.levels[hour]
        if (level == null) continue
        const weight = weights[pixel + corner]
        total += level * weight
        coverage += weight
      }
      if (coverage <= 0.12) {
        pixels[pixel + 3] = 0
        continue
      }
      const risk = Math.min(4, total / coverage)
      const lower = Math.floor(risk)
      const upper = Math.ceil(risk)
      const fraction = risk - lower
      for (let channel = 0; channel < 3; channel++) {
        pixels[pixel + channel] = palette[lower][channel] * (1 - fraction) + palette[upper][channel] * fraction
      }
      pixels[pixel + 3] = (28 + risk * 31) * Math.min(1, (coverage - 0.12) / 0.88)
    }
    context.putImageData(frame, 0, 0)
  }

  return { canvas, coordinates, draw }
}
