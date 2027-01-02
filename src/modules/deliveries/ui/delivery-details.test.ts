import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeliveryDetail, DeliveryList } from '../queries';
import { DeliveriesList } from './deliveries-list';
import { DeliveryDetails } from './delivery-details';

const context = { tenantId: 't', stationId: 's', stationName: 'Arcturus' };

const detail: DeliveryDetail = {
  stationTimezone: 'Africa/Harare',
  waterTestRequired: true,
  canConfirm: true,
  canCancel: false,
  transport: null,
  tanks: [
    {
      id: 'tk1',
      code: 'T1',
      productId: 'p1',
      productName: 'Diesel',
      unit: 'LITRES' as const,
      capacityLitres: '20000',
      poolCapacityLitres: '20000',
      booksLitres: '8000',
    },
  ],
  delivery: {
    id: 'd1',
    deliveryNoteNumber: 'DN-001',
    deliveredAt: '2026-10-20T08:00:00.000Z',
    businessDate: '2026-10-20',
    productId: 'p1',
    productName: 'Diesel',
    unit: 'LITRES' as const,
    supplierName: 'Puma Energy',
    transporter: null,
    transporterSupplierId: null,
    driver: 'T. Moyo',
    truckRegistration: 'ABC 1234',
    status: 'DRAFT',
    purchaseOrderNumber: null,
    noPoReason: null,
    noPoNote: null,
    supplierId: 's1',
    tankId: 'tk1',
    noteLitres: '10000',
    receivedLitres: '9990.5',
    shortageExcessLitres: '-9.5',
    receipt: 'PARTIAL',
    varianceCause: null,
    varianceNote: null,
    loadTemperatureC: null,
    dipMeasuredLitres: null,
    orderedLitres: null,
    dipVarianceLitres: null,
  },
  lossClaim: null,
  canRecordClaim: false,
  canApproveClaim: false,
  compartments: [
    {
      compartmentNumber: 1,
      noteLitres: '10000',
      receivedLitres: '9990.5',
      varianceLitres: '-9.5',
      variance: 'SHORT',
      seals: [{ sealNumber: 'S-1', intact: false }],
    },
  ],
  waterTest: null,
  driverConfirmation: null,
};

describe('delivery detail screens', () => {
  it('shows a partial delivery, the shortage and the water-test rule in plain words', () => {
    const html = renderToStaticMarkup(
      createElement(DeliveryDetails, {
        context,
        listHref: '/inventory/deliveries',
        initialData: detail,
      }),
    );
    expect(html).toContain('Delivery DN-001');
    expect(html).toContain('Partial delivery');
    expect(html).toContain('Short by 9.5 L');
    expect(html).toContain('Your owner needs a water test recorded');
    expect(html).toContain('Truck compartments');
    expect(html).toContain('Not confirmed by the driver');
  });

  it('is read-only once the delivery is confirmed', () => {
    const html = renderToStaticMarkup(
      createElement(DeliveryDetails, {
        context,
        listHref: '/inventory/deliveries',
        initialData: { ...detail, delivery: { ...detail.delivery, status: 'CONFIRMED' } },
      }),
    );
    expect(html).toContain('confirmed and locked');
    expect(html).not.toContain('Add a compartment');
    expect(html).not.toContain('Add a seal');
    expect(html).not.toContain('id="water-result"');
    expect(html).not.toContain('id="driver-name"');
    expect(html).toContain('S-1');
    // Only the driver confirmation can still be changed.
    expect(html).toContain('Update driver confirmation');
  });

  it('reads like a document until Edit is pressed, then offers the Edit button for a draft', () => {
    const html = renderToStaticMarkup(
      createElement(DeliveryDetails, {
        context,
        listHref: '/inventory/deliveries',
        initialData: detail,
      }),
    );
    expect(html).toContain('>Edit<');
    expect(html).toContain('Print');
    expect(html).toContain('Press Edit');
    // No fields and no save bar until editing starts.
    expect(html).not.toContain('Add a compartment');
    expect(html).not.toContain('id="water-result"');
    expect(html).not.toContain('Save changes');
  });

  it('offers Confirm delivery only on a draft, and only to people who may manage deliveries', () => {
    const render = (initialData: DeliveryDetail) =>
      renderToStaticMarkup(
        createElement(DeliveryDetails, { context, listHref: '/inventory/deliveries', initialData }),
      );
    expect(render(detail)).toContain('>Confirm delivery<');
    expect(render({ ...detail, canConfirm: false })).not.toContain('Confirm delivery');
    expect(
      render({ ...detail, delivery: { ...detail.delivery, status: 'CONFIRMED' } }),
    ).not.toContain('Confirm delivery');
  });

  it('says plainly whether the purchase order is answered, using the shared reason words', () => {
    const render = (noPoReason: string | null) =>
      renderToStaticMarkup(
        createElement(DeliveryDetails, {
          context,
          listHref: '/inventory/deliveries',
          initialData: { ...detail, delivery: { ...detail.delivery, noPoReason } },
        }),
      );
    expect(render(null)).toContain('Not answered yet.');
    const answered = render('CASH_PURCHASE');
    expect(answered).toContain('None. Bought for cash');
    expect(answered).not.toContain('Not answered yet.');
  });

  it('tells the truth when there are no deliveries', () => {
    const empty: DeliveryList = {
      lossReport: [],
      stationTimezone: 'Africa/Harare',
      waterTestRequired: false,
      canSetWaterTestRule: false,
      canRecord: true,
      tanks: [],
      deliveries: [],
    };
    const html = renderToStaticMarkup(
      createElement(DeliveriesList, { context, contextQuery: '', initialData: empty }),
    );
    expect(html).toContain('No deliveries yet');
  });

  it('does not offer to record a delivery to someone who may not', () => {
    const empty: DeliveryList = {
      lossReport: [],
      stationTimezone: 'Africa/Harare',
      waterTestRequired: false,
      canSetWaterTestRule: false,
      canRecord: false,
      tanks: [],
      deliveries: [],
    };
    const html = renderToStaticMarkup(
      createElement(DeliveriesList, { context, contextQuery: '', initialData: empty }),
    );
    expect(html).not.toContain('Record delivery');
    expect(html).not.toContain('Record one');
  });

  it('makes each delivery row one link to its details', () => {
    const list: DeliveryList = {
      lossReport: [],
      stationTimezone: 'Africa/Harare',
      waterTestRequired: false,
      canSetWaterTestRule: false,
      canRecord: true,
      tanks: [],
      deliveries: [
        {
          id: 'd1',
          deliveryNoteNumber: 'DN-001',
          deliveredAt: '2026-10-20T08:00:00.000Z',
          businessDate: '2026-10-20',
          productName: 'Diesel',
          unit: 'LITRES' as const,
          supplierName: null,
          status: 'DRAFT',
          noteLitres: '10000',
          receivedLitres: '9990.5',
          shortageExcessLitres: '-9.5',
          receipt: 'PARTIAL',
          compartmentCount: 0,
          hasWaterTest: false,
          driverConfirmed: null,
        },
      ],
    };
    const html = renderToStaticMarkup(
      createElement(DeliveriesList, { context, contextQuery: 'station=s', initialData: list }),
    );
    expect(html).toContain('class="row-link"');
    expect(html).toContain('/inventory/deliveries/d1?station=s');
    expect(html).toContain('Less than the note');
  });
});
