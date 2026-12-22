import { Wind } from '../components/wind'

const report = { knots: 1240.5, at: '2026-12-22T09:00:00Z' }

export default function Home() {
  return <main><Wind report={report} /></main>
}
