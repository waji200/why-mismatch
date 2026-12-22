'use client'
import { useState } from 'react'
import { ago } from '../lib/time'
import { Note } from './note'

export function Wind({ report }) {
  const [id] = useState(() => Math.random().toString(36))
  const mobile = typeof window !== 'undefined' && window.innerWidth < 600

  return (
    <section id={id}>
      <h2>{new Date(report.at).toLocaleTimeString()}</h2>
      <p>
        {mobile ? 'Wind' : 'Wind speed'}, measured {ago(report.at)}
        <Note />
      </p>
    </section>
  )
}
