import {NextResponse} from 'next/server';
export const dynamic='force-dynamic';
// Middleware has already validated both the local identity and the central entitlement.
export async function GET(){return NextResponse.json({active:true},{headers:{'Cache-Control':'no-store'}});}
