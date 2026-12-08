import type { GameState } from '../domain/state';
import { nearbyEvents } from '../domain/events/nearby';
import { historicalEvent } from '../domain/events/lifecycle';

export function storyPacing(state: GameState) {
  const nearby = nearbyEvents(state).eventIds.map(id => {
    const event = state.events[id];
    return {
      id, title: event.title, phase: event.developmentPhase ?? null, status: event.status,
      locationId: event.locationId, place: (event.locationId && state.locations[event.locationId]?.name) || event.locationText || null,
      participants: event.actorRefs.map(ref => ({ ...ref, name: ref.kind === 'protagonist' ? state.protagonist.name
        : ref.kind === 'npc' ? state.npc[ref.id]?.name : state.organizations[ref.id]?.name })),
      revealVia: event.revealVia ?? (event.continuation?.direction === 'protagonist' ? event.continuation.entry.channel : null),
    };
  });
  const recent = state.journal.slice(-3).map(({ turnId, story, scene }) => {
    const contacts = story.variableGuide.flatMap(guide => {
      const contact = guide.eventNarration ?? guide.eventInteraction;
      if (!contact) return [];
      const event = historicalEvent(state, contact.eventId);
      return [{ eventId: contact.eventId, title: event?.title, impact: event?.impact,
        contact: 'mode' in contact ? contact.mode : contact.action }];
    });
    // A late entry about an old milestone is not evidence of a recent intense scene.
    const milestones = scene ? state.timeline.filter(entry => {
      const detail = entry.chronicle;
      if (entry.sourceTurnId !== turnId || entry.knowledgeKind !== 'established'
        || detail?.category !== 'protagonist' || detail.nature !== 'fact') return false;
      const at = entry.occurredAt ?? (detail.time.precision === 'instant' ? detail.time.at : undefined);
      return at && Date.parse(scene.worldClock) <= Date.parse(at) && Date.parse(at) <= Date.parse(entry.recordedAt);
    }).map(entry => entry.title) : [];
    const experiencedMajor = milestones.length > 0 || contacts.some(event => event.contact === 'enter' && event.impact === 'major');
    return { turnId, summary: story.summary, contacts, ...(milestones.length ? { milestones } : {}), signal: experiencedMajor ? 'major_scene_event' : 'judge_from_summary' };
  });
  return { NEARBY_STORY_EVENTS: nearby, RECENT_STORY_INTENSITY: recent };
}
