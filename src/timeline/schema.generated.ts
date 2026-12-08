// Generated from packages/timeline-schema/timeline.schema.json by
// packages/timeline-schema/sync.mjs. Do not edit by hand.

/** The motion timeline JSON Schema (draft 2020-12) this build of ecmanim writes. */
export const TIMELINE_JSON_SCHEMA: Record<string, any> = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://ecmanim.dev/schemas/timeline/0.1/timeline.schema.json",
  "title": "Motion timeline",
  "description": "A versioned, tool-neutral description of a timed composition: markers (beat:N, bar:N, section:name, word:N, cue:name), layers stacked bottom to top, and per-layer keyframe or function tracks. Times are seconds. Written by ecmanim on each run (render --timeline) and readable by any tool in the pipeline.",
  "type": "object",
  "required": [
    "schemaVersion",
    "fps",
    "duration",
    "markers",
    "layers"
  ],
  "additionalProperties": false,
  "patternProperties": {
    "^x-": {}
  },
  "properties": {
    "$schema": {
      "type": "string"
    },
    "schemaVersion": {
      "type": "string",
      "description": "Version of this schema the document follows. 0.1.x documents validate against this schema.",
      "pattern": "^0\\.1\\.(0|[1-9][0-9]*)$"
    },
    "generator": {
      "type": "object",
      "description": "The tool that wrote the document.",
      "required": [
        "name"
      ],
      "additionalProperties": false,
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1
        },
        "version": {
          "type": "string"
        }
      }
    },
    "fps": {
      "type": "number",
      "exclusiveMinimum": 0,
      "description": "Frames per second of the output."
    },
    "duration": {
      "type": "number",
      "minimum": 0,
      "description": "Length in seconds (time of the last frame)."
    },
    "frameCount": {
      "type": "integer",
      "minimum": 0,
      "description": "Number of output frames."
    },
    "firstFrameTime": {
      "type": "number",
      "minimum": 0,
      "description": "Clock time shown by output frame 0. Frame i shows firstFrameTime + i / fps."
    },
    "size": {
      "type": "object",
      "description": "Output size in pixels.",
      "required": [
        "width",
        "height"
      ],
      "additionalProperties": false,
      "properties": {
        "width": {
          "type": "integer",
          "minimum": 1
        },
        "height": {
          "type": "integer",
          "minimum": 1
        }
      }
    },
    "frame": {
      "type": "object",
      "description": "Size of the visible area in scene units (ecmanim: 14.22 x 8 by default). Positions and sizes in tracks use these units, origin at the centre, y up.",
      "required": [
        "width",
        "height"
      ],
      "additionalProperties": false,
      "properties": {
        "width": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "height": {
          "type": "number",
          "exclusiveMinimum": 0
        }
      }
    },
    "markers": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/marker"
      }
    },
    "segments": {
      "type": "array",
      "description": "The play()/wait() segments that produced the timeline, in order (informational).",
      "items": {
        "$ref": "#/$defs/segment"
      }
    },
    "layers": {
      "type": "array",
      "description": "Layers, bottom to top.",
      "items": {
        "$ref": "#/$defs/layer"
      }
    }
  },
  "$defs": {
    "markerId": {
      "type": "string",
      "description": "namespace:name, e.g. beat:12, bar:4, section:chorus, word:37, cue:door-slam.",
      "pattern": "^[a-z][a-z0-9-]*:[^\\s]+$"
    },
    "marker": {
      "type": "object",
      "required": [
        "id",
        "t"
      ],
      "additionalProperties": false,
      "properties": {
        "id": {
          "$ref": "#/$defs/markerId"
        },
        "t": {
          "type": "number",
          "minimum": 0
        },
        "label": {
          "type": "string"
        }
      }
    },
    "timeRef": {
      "description": "Seconds, a marker id, or a marker id plus an offset in seconds.",
      "oneOf": [
        {
          "type": "number",
          "minimum": 0
        },
        {
          "$ref": "#/$defs/markerId"
        },
        {
          "type": "object",
          "required": [
            "marker"
          ],
          "additionalProperties": false,
          "properties": {
            "marker": {
              "$ref": "#/$defs/markerId"
            },
            "offset": {
              "type": "number"
            }
          }
        }
      ]
    },
    "value": {
      "description": "A track value: a number, a vector, a #rrggbb colour or another string, or a boolean.",
      "oneOf": [
        {
          "type": "number"
        },
        {
          "type": "array",
          "items": {
            "type": "number"
          },
          "minItems": 1
        },
        {
          "type": "string"
        },
        {
          "type": "boolean"
        }
      ]
    },
    "key": {
      "type": "object",
      "required": [
        "t",
        "v"
      ],
      "additionalProperties": false,
      "properties": {
        "t": {
          "type": "number",
          "minimum": 0,
          "description": "Time in seconds."
        },
        "v": {
          "$ref": "#/$defs/value"
        },
        "ease": {
          "type": "string",
          "minLength": 1,
          "description": "Eases the segment arriving at this key (a rate-function name such as smooth, easeInOutCubic, or bezier:x1,y1,x2,y2). Absent means linear."
        },
        "easeOut": {
          "type": "string",
          "minLength": 1,
          "description": "Eases the segment leaving this key; wins over the next key's ease. \"hold\" keeps this value until the next key."
        }
      }
    },
    "keyframesTrack": {
      "type": "object",
      "required": [
        "kind",
        "keys"
      ],
      "additionalProperties": false,
      "properties": {
        "kind": {
          "const": "keyframes"
        },
        "keys": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/key"
          },
          "minItems": 1,
          "description": "In time order. Two keys with the same t are a jump: the first is the value at t, the second the value right after it."
        }
      }
    },
    "functionTrack": {
      "type": "object",
      "description": "A value computed by code from time. keys holds samples at sampleRate so a reader without the code can still use it.",
      "required": [
        "kind",
        "sampleRate",
        "keys"
      ],
      "additionalProperties": false,
      "properties": {
        "kind": {
          "const": "function"
        },
        "ref": {
          "type": "object",
          "required": [
            "module",
            "export"
          ],
          "additionalProperties": false,
          "properties": {
            "module": {
              "type": "string",
              "minLength": 1
            },
            "export": {
              "type": "string",
              "minLength": 1
            }
          }
        },
        "sampleRate": {
          "type": "number",
          "exclusiveMinimum": 0
        },
        "keys": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/key"
          },
          "minItems": 1
        }
      }
    },
    "track": {
      "oneOf": [
        {
          "$ref": "#/$defs/keyframesTrack"
        },
        {
          "$ref": "#/$defs/functionTrack"
        }
      ]
    },
    "provenance": {
      "type": "object",
      "description": "Where a generated asset came from, so it can be found, credited and reused instead of regenerated.",
      "additionalProperties": false,
      "properties": {
        "generator": {
          "type": "string",
          "description": "Service or tool, e.g. a video-generation API."
        },
        "model": {
          "type": "string"
        },
        "modelVersion": {
          "type": "string"
        },
        "prompt": {
          "type": "string"
        },
        "negativePrompt": {
          "type": "string"
        },
        "seed": {
          "type": [
            "integer",
            "string"
          ]
        },
        "licence": {
          "type": "string",
          "description": "Licence or terms the output is under."
        },
        "createdAt": {
          "type": "string",
          "description": "ISO 8601 date-time."
        },
        "parents": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "Hashes of assets this one was made from."
        },
        "extra": {
          "type": "object"
        }
      }
    },
    "source": {
      "type": "object",
      "description": "The media a layer draws from.",
      "required": [
        "kind"
      ],
      "additionalProperties": false,
      "properties": {
        "uri": {
          "type": "string",
          "minLength": 1
        },
        "hash": {
          "type": "string",
          "pattern": "^sha256:[0-9a-f]{64}$"
        },
        "kind": {
          "enum": [
            "image",
            "video",
            "audio",
            "scene"
          ]
        },
        "width": {
          "type": "integer",
          "minimum": 1
        },
        "height": {
          "type": "integer",
          "minimum": 1
        },
        "duration": {
          "type": "number",
          "minimum": 0,
          "description": "Source length in seconds (video/audio)."
        },
        "in": {
          "type": "number",
          "minimum": 0,
          "description": "Source in-point in seconds."
        },
        "out": {
          "type": "number",
          "minimum": 0,
          "description": "Source out-point in seconds."
        },
        "rate": {
          "type": "number",
          "exclusiveMinimum": 0,
          "description": "Playback rate (1 = real time)."
        },
        "loop": {
          "type": "boolean"
        },
        "start": {
          "$ref": "#/$defs/timeRef",
          "description": "Composition time at which source time `in` plays."
        },
        "provenance": {
          "$ref": "#/$defs/provenance"
        }
      }
    },
    "layer": {
      "type": "object",
      "required": [
        "id",
        "type",
        "timeRange",
        "tracks"
      ],
      "additionalProperties": false,
      "patternProperties": {
        "^x-": {}
      },
      "properties": {
        "id": {
          "type": "string",
          "pattern": "^[A-Za-z0-9][A-Za-z0-9_.-]*$"
        },
        "type": {
          "type": "string",
          "pattern": "^[a-z][a-z0-9-]*$",
          "description": "Layer kind. Known: ecmanim (vector scene content), media (an image or video clip). Readers skip types they don't know."
        },
        "name": {
          "type": "string"
        },
        "class": {
          "type": "string",
          "description": "Producer-specific class of the content (ecmanim: the mobject class)."
        },
        "source": {
          "$ref": "#/$defs/source"
        },
        "timeRange": {
          "type": "array",
          "description": "[first, last] time the layer is on screen.",
          "prefixItems": [
            {
              "$ref": "#/$defs/timeRef"
            },
            {
              "$ref": "#/$defs/timeRef"
            }
          ],
          "items": false,
          "minItems": 2
        },
        "tracks": {
          "type": "object",
          "description": "Channel name -> track. Common channels: position [x,y,z], width, height, opacity, fillColor, strokeColor, fillOpacity, strokeOpacity, strokeWidth, strokeEnd, sourceTime, visible.",
          "propertyNames": {
            "pattern": "^[A-Za-z_][A-Za-z0-9_.-]*$"
          },
          "additionalProperties": {
            "$ref": "#/$defs/track"
          }
        },
        "blend": {
          "enum": [
            "normal",
            "multiply",
            "screen",
            "overlay",
            "darken",
            "lighten",
            "color-dodge",
            "color-burn",
            "hard-light",
            "soft-light",
            "difference",
            "exclusion",
            "hue",
            "saturation",
            "color",
            "luminosity",
            "add"
          ]
        },
        "mask": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "layer"
              ],
              "additionalProperties": false,
              "properties": {
                "layer": {
                  "type": "string"
                },
                "mode": {
                  "enum": [
                    "alpha",
                    "luma"
                  ]
                },
                "invert": {
                  "type": "boolean"
                }
              }
            }
          ]
        }
      }
    },
    "segment": {
      "type": "object",
      "required": [
        "index",
        "kind",
        "start",
        "end"
      ],
      "additionalProperties": false,
      "properties": {
        "index": {
          "type": "integer",
          "minimum": 0
        },
        "kind": {
          "enum": [
            "play",
            "wait"
          ]
        },
        "start": {
          "type": "number",
          "minimum": 0
        },
        "end": {
          "type": "number",
          "minimum": 0
        },
        "animations": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "at": {
          "$ref": "#/$defs/timeRef"
        },
        "offset": {
          "type": "number"
        },
        "until": {
          "$ref": "#/$defs/timeRef"
        }
      }
    }
  }
};
