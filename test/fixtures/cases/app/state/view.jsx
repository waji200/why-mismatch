'use client'
import {useState} from 'react'
export default function C(){const [n]=useState(()=>Math.random());return <p>{n}</p>}
