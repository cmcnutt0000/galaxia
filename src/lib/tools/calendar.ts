/**
 * Google Calendar API client — uses the user's OAuth access token.
 *
 * All operations hit the Google Calendar v3 REST API directly via fetch.
 */

const BASE_URL = "https://www.googleapis.com/calendar/v3";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CalendarEvent {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  start: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  end: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  htmlLink: string;
  status: string;
  creator?: { email: string; displayName?: string };
  organizer?: { email: string; displayName?: string };
  attendees?: Array<{
    email: string;
    displayName?: string;
    responseStatus: string;
  }>;
}

export interface CreateEventInput {
  summary: string;
  description?: string;
  location?: string;
  startDateTime: string; // ISO 8601
  endDateTime: string; // ISO 8601
  timeZone?: string;
  attendees?: string[]; // email addresses
}

export interface UpdateEventInput {
  eventId: string;
  summary?: string;
  description?: string;
  location?: string;
  startDateTime?: string;
  endDateTime?: string;
  timeZone?: string;
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

async function calFetch<T>(
  accessToken: string,
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${BASE_URL}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...((options.headers as Record<string, string>) || {}),
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google Calendar API ${response.status}: ${errorText}`);
  }

  return response.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Read operations
// ---------------------------------------------------------------------------

/**
 * List upcoming events for the next N days.
 */
export async function listUpcomingEvents(
  accessToken: string,
  days: number = 14,
  maxResults: number = 25
): Promise<CalendarEvent[]> {
  const now = new Date();
  const future = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  const params = new URLSearchParams({
    timeMin: now.toISOString(),
    timeMax: future.toISOString(),
    maxResults: String(maxResults),
    singleEvents: "true",
    orderBy: "startTime",
  });

  const data = await calFetch<{ items: CalendarEvent[] }>(
    accessToken,
    `/calendars/primary/events?${params}`
  );

  return data.items || [];
}

/**
 * Search events by text query.
 */
export async function searchEvents(
  accessToken: string,
  query: string,
  days: number = 30
): Promise<CalendarEvent[]> {
  const now = new Date();
  const future = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  const params = new URLSearchParams({
    q: query,
    timeMin: now.toISOString(),
    timeMax: future.toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "10",
  });

  const data = await calFetch<{ items: CalendarEvent[] }>(
    accessToken,
    `/calendars/primary/events?${params}`
  );

  return data.items || [];
}

// ---------------------------------------------------------------------------
// Write operations
// ---------------------------------------------------------------------------

/**
 * Create a new calendar event.
 */
export async function createEvent(
  accessToken: string,
  input: CreateEventInput
): Promise<CalendarEvent> {
  const body: Record<string, unknown> = {
    summary: input.summary,
    start: {
      dateTime: input.startDateTime,
      timeZone: input.timeZone || "America/New_York",
    },
    end: {
      dateTime: input.endDateTime,
      timeZone: input.timeZone || "America/New_York",
    },
  };

  if (input.description) body.description = input.description;
  if (input.location) body.location = input.location;
  if (input.attendees?.length) {
    body.attendees = input.attendees.map((email) => ({ email }));
  }

  return calFetch<CalendarEvent>(
    accessToken,
    "/calendars/primary/events",
    {
      method: "POST",
      body: JSON.stringify(body),
    }
  );
}

/**
 * Update an existing calendar event.
 */
export async function updateEvent(
  accessToken: string,
  input: UpdateEventInput
): Promise<CalendarEvent> {
  const body: Record<string, unknown> = {};
  if (input.summary) body.summary = input.summary;
  if (input.description) body.description = input.description;
  if (input.location) body.location = input.location;
  if (input.startDateTime) {
    body.start = {
      dateTime: input.startDateTime,
      timeZone: input.timeZone || "America/New_York",
    };
  }
  if (input.endDateTime) {
    body.end = {
      dateTime: input.endDateTime,
      timeZone: input.timeZone || "America/New_York",
    };
  }

  return calFetch<CalendarEvent>(
    accessToken,
    `/calendars/primary/events/${input.eventId}`,
    {
      method: "PATCH",
      body: JSON.stringify(body),
    }
  );
}

/**
 * Delete a calendar event.
 */
export async function deleteEvent(
  accessToken: string,
  eventId: string
): Promise<void> {
  const url = `${BASE_URL}/calendars/primary/events/${eventId}`;
  const response = await fetch(url, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok && response.status !== 204) {
    const errorText = await response.text();
    throw new Error(`Google Calendar API ${response.status}: ${errorText}`);
  }
}
