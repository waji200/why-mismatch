'use client'
import dynamic from 'next/dynamic'
const M=dynamic(()=>import('./map'),{ssr:false})
export default function P(){return <M/>}
