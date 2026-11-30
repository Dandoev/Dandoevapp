import {NextRequest,NextResponse} from 'next/server';
import {verifyPaystackSignature} from '@/lib/webhook';
import prisma from '@/lib/prisma';
import {verifySwapPayment} from '@/lib/swap/service';

export async function POST(req:NextRequest){
 const secret=process.env.PAYSTACK_SECRET_KEY;
 if(!secret)return NextResponse.json({error:'Webhook is not configured'},{status:503});
 const raw=await req.text();if(raw.length>32768)return NextResponse.json({error:'Payload too large'},{status:413});
 if(!verifyPaystackSignature(raw,req.headers.get('x-paystack-signature')||''))return NextResponse.json({error:'Unauthorized'},{status:401});
 try{const payload=JSON.parse(raw);if(payload.event!=='charge.success')return NextResponse.json({received:true});const ref=payload.data?.reference;if(typeof ref!=='string')return NextResponse.json({received:true});const order=await prisma.swapPurchase.findUnique({where:{id:ref}});if(order)await verifySwapPayment(order.id);return NextResponse.json({received:true});}catch{return NextResponse.json({error:'Payment reconciliation unavailable'},{status:503});}
}
