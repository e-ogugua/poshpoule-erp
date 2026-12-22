import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { sendOrderNotificationEmail } from '@/lib/email';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/auth';
import { rateLimit } from '@/lib/rate-limit';
import { createHash } from 'crypto';

const prisma = new PrismaClient();

// Guest quote requests: no account, payment, stock movement or
// availability guarantee. Staff confirm quotes manually.
const QUOTE_TOP_LEVEL_FIELDS = new Set([
  'customerName',
  'customerEmail',
  'customerPhone',
  'orderType',
  'deliveryAddress',
  'scheduledDate',
  'scheduledTime',
  'notes',
  'products',
]);

const QUOTE_ITEM_FIELDS = new Set(['productId', 'quantity']);

const MAX_PRODUCTS = 50;
const MAX_QUANTITY = 99;
const QUOTES_PER_HOUR = 5;
const DEDUPE_WINDOW_MS = 15 * 60 * 1000;

const recentQuotes = new Map<string, number>();

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  return (forwarded?.split(',')[0] ?? 'local').trim();
}

export async function GET() {
  try {
    // Order lists contain customer PII — admin session required.
    const session = await getServerSession(authOptions);
    if (!session?.user || session.user.role !== 'admin') {
      return new NextResponse('Unauthorized', { status: 401 });
    }
    const orders = await prisma.order.findMany({
      orderBy: {
        createdAt: 'desc'
      }
    });

    return NextResponse.json(orders);
  } catch (error) {
    console.error('Error fetching orders:', error);
    return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const ip = clientIp(request);
    if (!rateLimit(`quote:${ip}`, QUOTES_PER_HOUR, 60 * 60 * 1000)) {
      return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
    }

    const body: unknown = await request.json().catch(() => null);
    if (!isPlainObject(body)) {
      return badRequest('Invalid request body');
    }

    // Strict allowlist: price, status, identity and timestamps are
    // never accepted from the client.
    for (const key of Object.keys(body)) {
      if (!QUOTE_TOP_LEVEL_FIELDS.has(key)) {
        return badRequest(`Unexpected field: ${key}`);
      }
    }

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    const customerEmail = typeof body.customerEmail === 'string' ? body.customerEmail.trim() : '';
    const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
    const orderType = body.orderType;
    const deliveryAddress = typeof body.deliveryAddress === 'string' ? body.deliveryAddress.trim() : '';
    const scheduledDate = typeof body.scheduledDate === 'string' ? body.scheduledDate.trim() : '';
    const scheduledTime = typeof body.scheduledTime === 'string' ? body.scheduledTime.trim() : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

    if (!customerName || customerName.length > 100) {
      return badRequest('customerName is required (max 100 characters)');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail) || customerEmail.length > 254) {
      return badRequest('A valid customerEmail is required');
    }
    if (customerPhone && (!/^[+()\-.\s\d]{5,30}$/.test(customerPhone))) {
      return badRequest('customerPhone is invalid');
    }
    if (orderType !== 'pickup' && orderType !== 'delivery') {
      return badRequest('orderType must be "pickup" or "delivery"');
    }
    if (orderType === 'delivery' && (!deliveryAddress || deliveryAddress.length > 300)) {
      return badRequest('deliveryAddress is required for delivery orders');
    }
    if (scheduledDate && !/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
      return badRequest('scheduledDate must be YYYY-MM-DD');
    }
    if (scheduledTime && !/^\d{2}:\d{2}$/.test(scheduledTime)) {
      return badRequest('scheduledTime must be HH:MM');
    }
    if (notes.length > 1000) {
      return badRequest('notes is too long (max 1000 characters)');
    }

    const products = body.products;
    if (!Array.isArray(products) || products.length === 0 || products.length > MAX_PRODUCTS) {
      return badRequest(`products must be an array of 1-${MAX_PRODUCTS} items`);
    }

    const seen = new Set<string>();
    const requested: { productId: string; quantity: number }[] = [];
    for (const entry of products) {
      if (!isPlainObject(entry)) {
        return badRequest('Each product entry must be an object');
      }
      for (const key of Object.keys(entry)) {
        if (!QUOTE_ITEM_FIELDS.has(key)) {
          return badRequest(`Unexpected product field: ${key}`);
        }
      }
      const { productId, quantity } = entry;
      if (typeof productId !== 'string' || !productId || productId.length > 64) {
        return badRequest('productId is required');
      }
      if (seen.has(productId)) {
        return badRequest('Duplicate productId in request');
      }
      seen.add(productId);
      if (!Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > MAX_QUANTITY) {
        return badRequest(`quantity must be an integer between 1 and ${MAX_QUANTITY}`);
      }
      requested.push({ productId, quantity: quantity as number });
    }

    // Prices always come from the catalogue — never from the client.
    const catalogue = await prisma.product.findMany({
      where: { id: { in: requested.map((p) => p.productId) } },
    });
    const byId = new Map(catalogue.map((p) => [p.id, p]));
    const missing = requested.filter((p) => !byId.has(p.productId));
    if (missing.length > 0) {
      return badRequest('Unknown productId in request');
    }

    const items = requested.map((p) => {
      const product = byId.get(p.productId)!;
      return {
        productId: product.id,
        name: product.name,
        quantity: p.quantity,
        priceNaira: product.priceNaira,
        lineTotal: product.priceNaira * p.quantity,
      };
    });
    const totalAmount = items.reduce((sum, item) => sum + item.lineTotal, 0);

    // Cheap duplicate guard: identical contact + basket inside the window.
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ customerEmail, items: items.map((i) => [i.productId, i.quantity]) }))
      .digest('hex');
    const now = Date.now();
    for (const [key, ts] of recentQuotes) {
      if (now - ts > DEDUPE_WINDOW_MS) recentQuotes.delete(key);
    }
    if (recentQuotes.has(fingerprint)) {
      return NextResponse.json({ error: 'Duplicate quote request' }, { status: 409 });
    }
    recentQuotes.set(fingerprint, now);

    const newOrder = await prisma.order.create({
      data: {
        // Identity is server-assigned; client-supplied user ids are rejected
        // by the field allowlist above, so accounts cannot be spoofed.
        user_id: 'guest',
        totalAmount,
        status: 'pending',
        items,
        shipping_info: {
          requestType: 'quote',
          customerName,
          customerEmail,
          customerPhone,
          orderType,
          deliveryAddress: orderType === 'delivery' ? deliveryAddress : undefined,
          scheduledDate: scheduledDate || undefined,
          scheduledTime: scheduledTime || undefined,
          notes: notes || undefined,
        },
      },
    });

    // Staff notification only — failure must not lose the quote.
    try {
      await sendOrderNotificationEmail(newOrder);
      console.log('Order notification email sent');
    } catch (emailError) {
      console.error('Email notification failed:', emailError);
    }

    return NextResponse.json(
      { id: newOrder.id, status: newOrder.status, totalAmount: newOrder.totalAmount },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error creating quote request:', error);
    return NextResponse.json({ error: 'Failed to submit quote request' }, { status: 500 });
  }
}
