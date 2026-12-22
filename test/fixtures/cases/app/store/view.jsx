'use client'
export default function C(){let v='none';try{v=localStorage.getItem('v')??'empty'}catch{};return <p>{v}</p>}
