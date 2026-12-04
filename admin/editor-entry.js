import { Editor, Mark, Node, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';

const SAFE_URL = /^https:\/\//i;

const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => ['mark', mergeAttributes(HTMLAttributes), 0],
  addCommands() { return { toggleHighlight: () => ({ commands }) => commands.toggleMark(this.name) }; }
});

const InlineStyle = Mark.create({
  name: 'inlineStyle',
  parseHTML: () => [{ tag: 'span' }],
  addAttributes() {
    return {
      color: { default: null, parseHTML: (element) => element.style.color || null },
      fontSize: { default: null, parseHTML: (element) => element.style.fontSize || null }
    };
  },
  renderHTML: ({ HTMLAttributes }) => {
    const style = [HTMLAttributes.color && `color:${HTMLAttributes.color}`, HTMLAttributes.fontSize && `font-size:${HTMLAttributes.fontSize}`].filter(Boolean).join(';');
    return ['span', mergeAttributes(HTMLAttributes, style ? { style } : {}), 0];
  },
  addCommands() {
    return {
      setTextColor: (color) => ({ commands }) => commands.setMark(this.name, { color }),
      setTextSize: (fontSize) => ({ commands }) => commands.setMark(this.name, { fontSize })
    };
  }
});

const Video = Node.create({
  name: 'video',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null },
      controls: { default: true },
      preload: { default: 'metadata' },
      playsinline: { default: true }
    };
  },
  parseHTML: () => [{ tag: 'video[src]' }],
  renderHTML: ({ HTMLAttributes }) => ['video', mergeAttributes(HTMLAttributes, { controls: 'controls', preload: 'metadata', playsinline: 'playsinline' })],
  addCommands() {
    return {
      setVideo: (attributes) => ({ commands }) => commands.insertContent({ type: this.name, attrs: attributes })
    };
  }
});

const createEditor = (element, onUpdate) => {
  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({ link: false }),
      Image.configure({ allowBase64: false }),
      Video,
      Link.configure({ autolink: true, defaultProtocol: 'https', openOnClick: false }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight,
      InlineStyle
    ],
    content: element.innerHTML || '<p></p>',
    editorProps: {
      attributes: {
        class: 'rich-editor-content',
        'aria-label': '치료 사례 본문'
      }
    },
    onUpdate: () => onUpdate?.(editor)
  });

  return {
    getHTML: () => editor.getHTML(),
    getJSON: () => editor.getJSON(),
    getText: () => editor.getText(),
    setHTML: (html) => editor.commands.setContent(html || '<p></p>', { emitUpdate: false }),
    focus: () => editor.commands.focus(),
    destroy: () => editor.destroy(),
    run: (action) => {
      const chain = editor.chain().focus();
      const commands = {
        heading2: () => chain.toggleHeading({ level: 2 }).run(),
        heading3: () => chain.toggleHeading({ level: 3 }).run(),
        bold: () => chain.toggleBold().run(),
        highlight: () => chain.toggleHighlight().run(),
        bulletList: () => chain.toggleBulletList().run(),
        orderedList: () => chain.toggleOrderedList().run(),
        blockquote: () => chain.toggleBlockquote().run(),
        horizontalRule: () => chain.setHorizontalRule().run(),
        alignLeft: () => chain.setTextAlign('left').run(),
        alignCenter: () => chain.setTextAlign('center').run(),
        alignRight: () => chain.setTextAlign('right').run(),
        insertTable: () => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
        undo: () => chain.undo().run(),
        redo: () => chain.redo().run()
      };
      return commands[action]?.();
    },
    addLink: (url) => {
      if (!SAFE_URL.test(url || '')) return false;
      return editor.chain().focus().extendMarkRange('link').setLink({ href: url, target: '_blank', rel: 'noopener noreferrer' }).run();
    },
    addImage: ({ src, alt = '' }) => {
      if (!SAFE_URL.test(src || '')) return false;
      return editor.chain().focus().setImage({ src, alt, loading: 'lazy' }).run();
    },
    addVideo: ({ src }) => {
      if (!SAFE_URL.test(src || '')) return false;
      return editor.chain().focus().setVideo({ src, controls: true, preload: 'metadata', playsinline: true }).run();
    },
    setTextColor: (color) => /^#[0-9a-f]{3,8}$/i.test(color || '') && editor.chain().focus().setTextColor(color).run(),
    setTextSize: (fontSize) => /^(1[2-9]|[2-3]\d)px$/.test(fontSize || '') && editor.chain().focus().setTextSize(fontSize).run(),
    clearTextSize: () => editor.chain().focus().setMark('inlineStyle', { fontSize: null }).run()
  };
};

window.IFOREST_TIPTAP = { createEditor };
