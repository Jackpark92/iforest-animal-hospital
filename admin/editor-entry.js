import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';

const SAFE_URL = /^https:\/\//i;

const createEditor = (element, onUpdate) => {
  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({ link: false }),
      Image.configure({ allowBase64: false }),
      Link.configure({ autolink: true, defaultProtocol: 'https', openOnClick: false }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      TextAlign.configure({ types: ['heading', 'paragraph'] })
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
    }
  };
};

window.IFOREST_TIPTAP = { createEditor };
