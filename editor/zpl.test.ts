import { assert, test } from 'orca/testing'
import { StringStream } from '../vendor/codemirror.js'
import { zplParser } from './zpl'

function tokens(...lines: string[]) {
  const state = zplParser.startState!(2)
  const out: [string, string | null][] = []
  for (const line of lines) {
    const stream = new StringStream(line, 2, 2)
    while (!stream.eol()) {
      stream.start = stream.pos
      const style = zplParser.token(stream, state)
      out.push([stream.current(), style])
    }
  }
  return out
}

test('field data with commas and digits stays data until the next command', () => {
  assert.deepEqual(tokens('^FO50,60^FDJohn, 100^FS'), [
    ['^FO', 'keyword'],
    ['50', 'number'],
    [',', 'separator'],
    ['60', 'number'],
    ['^FD', 'keyword'],
    ['John, 100', 'string'],
    ['^FS', 'keyword']
  ])
})

test('format bounds, font parameters and ^FX comments', () => {
  assert.deepEqual(tokens('^XA', '^A0N,30^FX note, 1^XZ'), [
    ['^XA', 'controlKeyword'],
    ['^A0', 'keyword'],
    ['N', 'atom'],
    [',', 'separator'],
    ['30', 'number'],
    ['^FX', 'keyword'],
    [' note, 1', 'comment'],
    ['^XZ', 'controlKeyword']
  ])
})

test('field data continues on the next line and a bare caret never stalls', () => {
  assert.deepEqual(tokens('^FDa', 'b^', '^FS'), [
    ['^FD', 'keyword'],
    ['a', 'string'],
    ['b', 'string'],
    ['^', 'string'],
    ['^FS', 'keyword']
  ])
})
