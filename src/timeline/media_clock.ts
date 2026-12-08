// Shared between Scene and MediaLayer without an import cycle: the Scene only
// walks its mobject tree for clock-driven layers once one has been created.
export const mediaClock = { count: 0 };
