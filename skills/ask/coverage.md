# Coverage scan (for a spec)

Before asking about a spec, mark each category **Clear**, **Partial** or **Missing**. A Partial or Missing one is a candidate question, unless the answer wouldn't change what gets built or how it's tested, or it's only about implementation method or task breakdown (those are your calls, or the plan's).

<!-- From github/spec-kit `/clarify` ambiguity taxonomy (MIT, © GitHub, Inc.) -->
- **Functional scope and behaviour:** core user goals and success criteria; explicit out-of-scope declarations; user roles or personas.
- **Domain and data model:** entities, attributes, relationships; identity and uniqueness rules; lifecycle and state transitions; data volume and scale assumptions.
- **Interaction and UX flow:** critical user journeys; error, empty and loading states; accessibility or localisation notes.
- **Non-functional quality:** performance targets; scalability limits; reliability and recovery; observability; security and privacy (authN/Z, data protection, threat assumptions); compliance constraints.
- **Integration and external dependencies:** external services and APIs and their failure modes; import and export formats; protocol and versioning assumptions.
- **Edge cases and failure handling:** negative scenarios; rate limiting; conflict resolution (for example concurrent edits).
- **Constraints and trade-offs:** technical constraints (language, storage, hosting); explicit trade-offs or rejected alternatives.
- **Terminology:** canonical terms; avoided synonyms.
- **Completion signals:** acceptance criteria a test can check; measurable definition of done.
- **Placeholders:** TODOs and unresolved decisions; vague adjectives ("robust", "intuitive", "fast") with no measure.

Pick the top questions by impact × uncertainty. Anything left unresolved goes under the spec's Open questions or Out of scope, with the reason.
