import { assert, test } from 'orca/testing'
import { StringStream } from '../vendor/codemirror.js'
import { fillPlaceholders, labelDots, placeholders, zplParser } from './zpl'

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

test('label size comes from ^PW and ^LL, in dots, when the file sets them', () => {
  assert.deepEqual(labelDots('^XA\n^PON\n^PW421\n^LL283\n^LH0,0\n^XZ'), { width: 421, height: 283 })
  assert.deepEqual(labelDots('^XA^pw 812^XZ'), { width: 812, height: undefined })
  assert.deepEqual(labelDots('^XA^LH0,0^FDLL99^FS^XZ'), { width: undefined, height: undefined })
})

test('placeholders: every mustache form, each name once, empty values left as written', () => {
  const template = '^FD{{imei1}}^FS^FD{{ imei1 }}^FS^FD{{{serial}}}^FS^PQ{{&copies}}'
  assert.deepEqual(placeholders(template), ['imei1', 'serial', 'copies'])
  assert.equal(
    fillPlaceholders(template, { imei1: '356938035643809', serial: '', copies: '2' }),
    '^FD356938035643809^FS^FD356938035643809^FS^FD{{{serial}}}^FS^PQ2'
  )
})
