export function ago(iso) {
  return `${Math.round((Date.now() - new Date(iso)) / 1000)} seconds ago`
}
