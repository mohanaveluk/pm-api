import { earliestToday } from './rfq.service';

describe('bid closing date: "today"', () => {
  it('is the date it still is somewhere (UTC−12), so an evening in the Americas is not already tomorrow', () => {
    // 8:54 PM Dec 6 in Chicago = 02:54 Dec 7 UTC: Dec 6 must still be accepted.
    expect(earliestToday(new Date('2026-12-07T02:54:00Z'))).toBe('2026-12-06');
    // Late on Dec 7 UTC every time zone has reached Dec 7.
    expect(earliestToday(new Date('2026-12-07T23:00:00Z'))).toBe('2026-12-07');
  });
});
