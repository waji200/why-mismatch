'use client'
import {useEffect,useState} from 'react'
export default function C(){const [m,s]=useState(false);useEffect(()=>s(true),[]);if(!m) return null;return <p>{Math.random()}</p>}
