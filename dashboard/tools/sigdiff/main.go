// sigdiff prints, as JSON, how the top-level declarations of one Go file
// changed between two versions: signatures only, plus whether a body changed.
// Usage: sigdiff <base-file|-> <head-file|->   ("-" = file absent)
package main

import (
	"bytes"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/printer"
	"go/token"
	"os"
	"strings"
)

type decl struct {
	Key      string `json:"key"`  // stable identity: kind:container.name
	Kind     string `json:"kind"` // func, method, type, field, ifacemethod, const, var
	Name     string `json:"name"`
	Parent   string `json:"parent,omitempty"` // receiver/type for methods & fields
	Exported bool   `json:"exported"`
	Sig      string `json:"sig"`
	Body     string `json:"-"`
	Line     int    `json:"line"`
}

type change struct {
	Key      string `json:"key"`
	Kind     string `json:"kind"`
	Name     string `json:"name"`
	Parent   string `json:"parent,omitempty"`
	Exported bool   `json:"exported"`
	Status   string `json:"status"` // added, removed, changed, body
	Base     string `json:"base,omitempty"`
	Head     string `json:"head,omitempty"`
	BaseLine int    `json:"baseLine,omitempty"`
	HeadLine int    `json:"headLine,omitempty"`
}

// rng is where one top-level declaration sits in a file (1-based lines,
// doc comment included), so diff rows can be grouped by declaration.
type rng struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Start int    `json:"start"`
	End   int    `json:"end"`
}

type out struct {
	Package    string   `json:"package"`
	Changes    []change `json:"changes"`
	BaseRanges []rng    `json:"baseRanges"`
	HeadRanges []rng    `json:"headRanges"`
	Error      string   `json:"error,omitempty"`
}

func main() {
	var o out
	base, bpkg, br, err1 := load(os.Args[1])
	head, hpkg, hr, err2 := load(os.Args[2])
	o.BaseRanges, o.HeadRanges = br, hr
	if err1 != nil {
		o.Error = err1.Error()
	}
	if err2 != nil {
		o.Error = err2.Error()
	}
	o.Package = hpkg
	if o.Package == "" {
		o.Package = bpkg
	}
	bm := map[string]decl{}
	for _, d := range base {
		bm[d.Key] = d
	}
	hm := map[string]bool{}
	for _, h := range head {
		hm[h.Key] = true
		b, ok := bm[h.Key]
		c := change{Key: h.Key, Kind: h.Kind, Name: h.Name, Parent: h.Parent, Exported: h.Exported, Head: h.Sig, HeadLine: h.Line}
		switch {
		case !ok:
			c.Status = "added"
		case b.Sig != h.Sig:
			c.Status, c.Base, c.BaseLine = "changed", b.Sig, b.Line
		case b.Body != h.Body:
			c.Status, c.Base, c.BaseLine = "body", b.Sig, b.Line
		default:
			continue
		}
		o.Changes = append(o.Changes, c)
	}
	for _, b := range base {
		if !hm[b.Key] {
			o.Changes = append(o.Changes, change{Key: b.Key, Kind: b.Kind, Name: b.Name, Parent: b.Parent, Exported: b.Exported, Status: "removed", Base: b.Sig, BaseLine: b.Line})
		}
	}
	if o.Changes == nil {
		o.Changes = []change{}
	}
	json.NewEncoder(os.Stdout).Encode(o)
}

func load(path string) ([]decl, string, []rng, error) {
	if path == "-" {
		return nil, "", []rng{}, nil
	}
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, path, nil, parser.SkipObjectResolution|parser.ParseComments)
	if err != nil {
		return nil, "", []rng{}, err
	}
	rs := ranges(fset, f)
	p := func(n any) string {
		var buf bytes.Buffer
		printer.Fprint(&buf, fset, n)
		return buf.String()
	}
	line := func(n ast.Node) int { return fset.Position(n.Pos()).Line }
	var ds []decl
	add := func(d decl) { d.Exported = ast.IsExported(d.Name); ds = append(ds, d) }
	for _, gd := range f.Decls {
		switch gd := gd.(type) {
		case *ast.FuncDecl:
			body := ""
			if gd.Body != nil {
				body = p(gd.Body)
			}
			cp := *gd
			cp.Body, cp.Doc = nil, nil
			d := decl{Kind: "func", Name: gd.Name.Name, Sig: p(&cp), Body: body, Line: line(gd)}
			if gd.Recv != nil && len(gd.Recv.List) > 0 {
				d.Kind = "method"
				d.Parent = recvName(gd.Recv.List[0].Type)
			}
			d.Key = d.Kind + ":" + d.Parent + "." + d.Name
			add(d)
		case *ast.GenDecl:
			for _, sp := range gd.Specs {
				switch sp := sp.(type) {
				case *ast.TypeSpec:
					name := sp.Name.Name
					switch t := sp.Type.(type) {
					case *ast.StructType:
						add(decl{Key: "type:." + name, Kind: "type", Name: name, Sig: "type " + name + tparams(p, sp) + " struct", Line: line(sp)})
						for _, fl := range t.Fields.List {
							ty := p(fl.Type)
							tag := ""
							if fl.Tag != nil {
								tag = " " + fl.Tag.Value
							}
							names := fl.Names
							if len(names) == 0 { // embedded
								n := strings.TrimPrefix(ty, "*")
								if i := strings.LastIndex(n, "."); i >= 0 {
									n = n[i+1:]
								}
								add(decl{Key: "field:" + name + "." + n, Kind: "field", Parent: name, Name: n, Sig: ty + tag, Line: line(fl)})
								continue
							}
							for _, nm := range names {
								add(decl{Key: "field:" + name + "." + nm.Name, Kind: "field", Parent: name, Name: nm.Name, Sig: nm.Name + " " + ty + tag, Line: line(fl)})
							}
						}
					case *ast.InterfaceType:
						add(decl{Key: "type:." + name, Kind: "type", Name: name, Sig: "type " + name + tparams(p, sp) + " interface", Line: line(sp)})
						for _, m := range t.Methods.List {
							if len(m.Names) == 0 {
								ty := p(m.Type)
								add(decl{Key: "ifacemethod:" + name + "." + ty, Kind: "ifacemethod", Parent: name, Name: ty, Sig: ty, Line: line(m)})
								continue
							}
							for _, nm := range m.Names {
								sig := nm.Name + strings.TrimPrefix(p(m.Type), "func")
								add(decl{Key: "ifacemethod:" + name + "." + nm.Name, Kind: "ifacemethod", Parent: name, Name: nm.Name, Sig: sig, Line: line(m)})
							}
						}
					default:
						eq := " "
						if sp.Assign.IsValid() {
							eq = " = "
						}
						add(decl{Key: "type:." + name, Kind: "type", Name: name, Sig: "type " + name + tparams(p, sp) + eq + p(sp.Type), Line: line(sp)})
					}
				case *ast.ValueSpec:
					kind := "var"
					if gd.Tok == token.CONST {
						kind = "const"
					}
					for i, nm := range sp.Names {
						if nm.Name == "_" {
							continue
						}
						sig := kind + " " + nm.Name
						if sp.Type != nil {
							sig += " " + p(sp.Type)
						}
						body := ""
						if i < len(sp.Values) {
							v := p(sp.Values[i])
							if kind == "const" || len(v) <= 80 && !strings.Contains(v, "\n") {
								sig += " = " + v
							} else {
								sig += " = …"
								body = v
							}
						}
						add(decl{Key: kind + ":." + nm.Name, Kind: kind, Name: nm.Name, Sig: sig, Body: body, Line: line(nm)})
					}
				}
			}
		}
	}
	return ds, f.Name.Name, rs, nil
}

func ranges(fset *token.FileSet, f *ast.File) []rng {
	ln := func(p token.Pos) int { return fset.Position(p).Line }
	rs := []rng{}
	for _, d := range f.Decls {
		switch d := d.(type) {
		case *ast.FuncDecl:
			start := d.Pos()
			if d.Doc != nil {
				start = d.Doc.Pos()
			}
			key, label := "func:."+d.Name.Name, "func "+d.Name.Name
			if d.Recv != nil && len(d.Recv.List) > 0 {
				r := recvName(d.Recv.List[0].Type)
				key, label = "method:"+r+"."+d.Name.Name, "func ("+r+") "+d.Name.Name
			}
			rs = append(rs, rng{key, label, ln(start), ln(d.End())})
		case *ast.GenDecl:
			grouped := d.Lparen.IsValid()
			for _, sp := range d.Specs {
				start, end := sp.Pos(), sp.End()
				if !grouped {
					start, end = d.Pos(), d.End()
					if d.Doc != nil {
						start = d.Doc.Pos()
					}
				}
				switch sp := sp.(type) {
				case *ast.TypeSpec:
					if grouped && sp.Doc != nil {
						start = sp.Doc.Pos()
					}
					rs = append(rs, rng{"type:." + sp.Name.Name, "type " + sp.Name.Name, ln(start), ln(end)})
				case *ast.ValueSpec:
					if grouped && sp.Doc != nil {
						start = sp.Doc.Pos()
					}
					kind := "var"
					if d.Tok == token.CONST {
						kind = "const"
					}
					if d.Tok == token.IMPORT {
						continue
					}
					names := []string{}
					for _, n := range sp.Names {
						names = append(names, n.Name)
					}
					rs = append(rs, rng{kind + ":." + names[0], kind + " " + strings.Join(names, ", "), ln(start), ln(end)})
				case *ast.ImportSpec:
					rs = append(rs, rng{"import", "imports", ln(d.Pos()), ln(d.End())})
				}
				if d.Tok == token.IMPORT {
					break
				}
			}
		}
	}
	return rs
}

func tparams(p func(any) string, sp *ast.TypeSpec) string {
	if sp.TypeParams == nil {
		return ""
	}
	return "[" + strings.TrimSuffix(strings.TrimPrefix(p(sp.TypeParams), "("), ")") + "]"
}

func recvName(e ast.Expr) string {
	switch t := e.(type) {
	case *ast.StarExpr:
		return recvName(t.X)
	case *ast.IndexExpr:
		return recvName(t.X)
	case *ast.IndexListExpr:
		return recvName(t.X)
	case *ast.Ident:
		return t.Name
	}
	return "?"
}
