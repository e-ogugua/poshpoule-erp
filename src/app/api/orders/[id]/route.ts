import { NextRequest, NextResponse } from 'next/server';
import { PrismaClient } from '@prisma/client';
import { requireAdmin, unauthorizedResponse } from '@/lib/admin-auth';

const prisma = new PrismaClient();

const ORDER_STATUSES = new Set(['pending', 'confirmed', 'completed', 'cancelled']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin())) {
      return unauthorizedResponse();
    }

    const params = await context.params;
    const body: unknown = await request.json().catch(() => null);
    if (!isPlainObject(body)) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    // Only the fulfilment status may be changed by admins. Price,
    // items, identity and timestamps are never client-editable.
    for (const key of Object.keys(body)) {
      if (key !== 'status') {
        return NextResponse.json({ error: `Unexpected field: ${key}` }, { status: 400 });
      }
    }
    if (typeof body.status !== 'string' || !ORDER_STATUSES.has(body.status)) {
      return NextResponse.json(
        { error: `status must be one of: ${[...ORDER_STATUSES].join(', ')}` },
        { status: 400 }
      );
    }

    const updatedOrder = await prisma.order.update({
      where: { id: params.id },
      data: { status: body.status }
    });

    return NextResponse.json({ id: updatedOrder.id, status: updatedOrder.status });
  } catch (error) {
    console.error('Error updating order:', error);
    if (error instanceof Error && error.message.includes('Record not found')) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    return NextResponse.json({ error: 'Failed to update order' }, { status: 500 });
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin())) {
      return unauthorizedResponse();
    }

    const params = await context.params;

    const order = await prisma.order.findUnique({
      where: { id: params.id }
    });

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    return NextResponse.json(order);
  } catch (error) {
    console.error('Error fetching order:', error);
    return NextResponse.json({ error: 'Failed to fetch order' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin())) {
      return unauthorizedResponse();
    }

    const params = await context.params;
    await prisma.order.delete({ where: { id: params.id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting order:', error);
    if (error instanceof Error && error.message.includes('Record not found')) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    return NextResponse.json({ error: 'Failed to delete order' }, { status: 500 });
  }
}
