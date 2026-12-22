'use client'
export default function C(){return typeof window==='undefined'?<p>server</p>:<p>browser</p>}
