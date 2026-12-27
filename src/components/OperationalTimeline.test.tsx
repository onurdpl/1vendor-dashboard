import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { OperationalLinkCards, OperationalTimeline } from './OperationalTimeline';

describe('OperationalTimeline', () => {
  it('renders compact timeline events with navigation links', () => {
    render(
      <MemoryRouter>
        <OperationalTimeline
          events={[
            {
              id: 'return-requested',
              title: 'Return requested',
              description: 'Customer return activity',
              at: '2026-05-13T10:00:00Z',
              href: '/returns/ret-1',
              status: 'Requested',
              tone: 'attention',
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Return requested')).toHaveAttribute('href', '/returns/ret-1');
    expect(screen.getByText('Customer return activity')).toBeInTheDocument();
    expect(screen.getByText('Requested')).toBeInTheDocument();
  });

  it('omits admin-only events for vendors', () => {
    render(
      <MemoryRouter>
        <OperationalTimeline
          audience="vendor"
          events={[
            { id: 'public', title: 'Support ticket opened' },
            { id: 'admin-note', title: 'Internal note added', visibility: 'admin' },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Support ticket opened')).toBeInTheDocument();
    expect(screen.queryByText('Internal note added')).not.toBeInTheDocument();
  });
});

describe('OperationalLinkCards', () => {
  it('renders related object navigation and empty states', () => {
    const { rerender } = render(
      <MemoryRouter>
        <OperationalLinkCards
          title="Related records"
          links={[
            {
              id: 'order-1029',
              eyebrow: 'Order',
              title: 'Order #1029',
              href: '/orders/order-1029',
              status: 'Linked',
              tone: 'info',
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Order #1029').closest('a')).toHaveAttribute('href', '/orders/order-1029');
    expect(screen.getByText('Linked')).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <OperationalLinkCards title="Related records" links={[]} />
      </MemoryRouter>,
    );

    expect(screen.getByText('No related records.')).toBeInTheDocument();
  });
});

import {formatBusinessDateTime,formatCalendarDate,businessCalendarDay,businessDayDistance,formatDateTime} from '../services/real/formatting';
describe('Approved business timestamp and literal calendar contracts',()=>{
 it.each(['Europe/Istanbul','Europe/Vienna','UTC','America/Los_Angeles'])('preserves Istanbul instants, literal dates and explicit UTC periods under %s',zone=>{
  const previous=process.env.TZ;process.env.TZ=zone;
  try{
   expect(formatBusinessDateTime('2026-12-26T22:30:00Z',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})).toBe('12/27/2026, 01:30');
   expect(businessCalendarDay('2026-03-31T22:30:00Z')).toBe('2026-04-01');
   expect(formatCalendarDate('2026-04-01',{month:'short',day:'numeric'})).toBe('Apr 1');
   expect(formatCalendarDate('2026-02-30')).toBe('—');
   expect(businessDayDistance('2026-03-31T22:30:00Z',new Date('2026-04-01T00:30:00Z'))).toBe(0);
   expect(businessDayDistance('2026-03-30T22:30:00Z',new Date('2026-03-31T22:30:00Z'))).toBe(1);
   expect(formatBusinessDateTime('2026-03-31T22:30:00Z',{month:'short',timeZone:'UTC'})).toBe('Mar');
   expect(formatDateTime('2026-03-31T22:30:00Z',{month:'short',timeZone:'UTC'})).toBe('Mar');
   expect(businessCalendarDay('2026-03-29T00:30:00Z')).toBe('2026-03-29');
   expect(businessCalendarDay('2026-10-25T22:30:00Z')).toBe('2026-10-26');
   expect(formatBusinessDateTime('invalid')).toBe('—');
  }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
 });
});
