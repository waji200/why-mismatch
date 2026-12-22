'use client'
import {useEffect,useState} from 'react'
export default function C(){const [n,s]=useState(0);useEffect(()=>s(Date.now()),[]);return <p>{n}</p>}
