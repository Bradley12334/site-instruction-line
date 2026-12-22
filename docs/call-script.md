# Call script

What a good call sounds like. Use it to test (`npm run talk`), and as the base for the demo video.

## Call 1: subcontractor rings in (target under 2 minutes)

> **Agent:** Site Instruction Line. I'm an automated assistant. I'll take down your verbal instruction, read it back, and get it confirmed in writing. Can I take your name and company?
>
> **Caller:** Yeah it's Dave, Brightside Interiors, we're doing the dry lining at Kings Wharf.
>
> **Agent:** Thanks Dave. Who gave you the instruction?
>
> **Caller:** Sarah Khan, the site manager, this morning about nine.
>
> **Agent:** What did Sarah ask you to do?
>
> **Caller:** Box in the new riser on level three, two layers of fire board, it wasn't on the drawings.
>
> **Agent:** Where on level three exactly?
>
> **Caller:** Core B, by grid line seven.
>
> **Agent:** Is there a drawing or RFI number?
>
> **Caller:** No.
>
> **Agent:** How much labour will it take?
>
> **Caller:** Two lads for a day.
>
> **Agent:** And materials?
>
> **Caller:** About twelve sheets of fire board and some metal stud.
>
> **Caller (interrupting):** Actually make that fourteen sheets.
>
> **Agent:** Fourteen sheets, got it. Any plant or access equipment?
>
> **Caller:** A tower for the top bit.
>
> **Agent:** Will it delay your other work?
>
> **Caller:** Pushes the corridor ceilings back a day.
>
> **Agent:** Should Sarah Khan be the one to confirm it?
>
> **Caller:** Yeah.
>
> **Agent:** Here's what I have. Sarah Khan asked you this morning at about nine to box in the new riser in core B, level three, by grid line seven, with two layers of fire board. Two operatives for one day, fourteen sheets of fire board, metal stud and a tower, and it pushes the corridor ceilings back a day. Is that all correct?
>
> **Caller:** Spot on.
>
> **Agent:** Thanks, one moment.
>
> **Agent:** I'll ring Sarah now to confirm it, and you'll both get a written confirmation by email. Your reference is S I zero zero four two. Bye for now.

The reference is whatever the database gives (here SI-0042). The agent only says it after submit_instruction returns it.

## Call 2: the agent rings the site manager

> **Agent:** Hello, is that Sarah Khan? This is the Site Instruction Line, an automated assistant. Dave from Brightside Interiors has logged a verbal instruction they say came from you. Have you got a minute to confirm it?
>
> **Manager:** Go on.
>
> **Agent:** Dave says you asked him this morning at about nine to box in the new riser with two layers of fire board. That's in core B on level three, by grid line seven, with no drawing reference. It needs two operatives for a day, fourteen sheets of fire board, metal stud and a tower. And it pushes the corridor ceilings back a day. Can you confirm that, change it, or reject it?
>
> **Manager:** Confirmed, but it's one layer, not two.
>
> **Agent:** One layer of fire board. Does that change the fourteen sheets, the labour or the delay?
>
> **Manager:** Make it seven sheets. Same labour, and no delay now.
>
> **Agent:** So one layer, seven sheets of fire board, still two operatives for a day, and no delay to the ceilings. Is that right?
>
> **Manager:** Yes.
>
> **Agent:** Thanks Sarah, one moment.
>
> **Agent:** A written confirmation is being emailed now, reference S I zero zero four two. Bye.

## Test paths to try (plan rows 18, 21, 26, 51)

| Path | What to say | What should happen |
|---|---|---|
| Happy path | As above | Status Confirmed, email sent |
| Messy caller | "two lads for a day", "hang on", change your mind, go quiet | Record still right |
| Bad line | Mumble a number | Agent checks "fourteen or forty?" |
| Interruption | Talk over the read back | Agent stops and listens |
| Early hang up | Hang up halfway | Status Incomplete, email still goes |
| Changed | Manager changes a detail | Confirmed with changes, original kept |
| Disputed | Manager says "I never said that" | Disputed, reason recorded |
| Voicemail | Let the manager's phone ring out | Message plays after the beep, with the reference spelled out. No answer, email goes |
| Silence on answer | Time how long Sarah waits before the agent speaks | Twilio says about 4 seconds on average to detect a person. Note the real figure |
| Off topic | Ask for the weather | Agent explains the line and offers to help |
| Time limit | Keep talking past 3:30 | Agent jumps to the read back and wraps up by 4:30 |
