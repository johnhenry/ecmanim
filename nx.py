import networkx as nx, json
V=[1,2,3,4,5,6];E=[(1,2),(2,3),(3,4),(4,5),(5,6),(6,1),(5,1),(1,3),(3,5)]
G=nx.Graph();G.add_nodes_from(V);G.add_edges_from(E)
f=lambda p:[[round(float(c),7) for c in p[v]] for v in p if True]
o=lambda p,V=V:[[round(float(c),7) for c in p[v]] for v in V]
r={"spiral":o(nx.spiral_layout(G)),"spiralEquidistant":o(nx.spiral_layout(G,equidistant=True,resolution=0.5)),"kamada":o(nx.kamada_kawai_layout(G))}
for v,s in zip(V,[0,0,1,1,1,2]): G.nodes[v]["subset"]=s
r["partite"]=o(nx.multipartite_layout(G))
P=nx.path_graph([1,2,3,4,5]); r["spectral"]=o(nx.spectral_layout(P),[1,2,3,4,5])
print("NX",nx.__version__,json.dumps(r))
